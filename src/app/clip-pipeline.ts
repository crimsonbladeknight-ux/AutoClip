import fs from 'node:fs/promises';
import path from 'node:path';
import type { AutoClipDb } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import { mediaPaths } from '../infra/schema.ts';
import {
  checkGenerationDedup,
  type Clip as DomainClip,
  type VisualPreset,
} from '../domain/clip-state-machine.ts';
import { JobExecutionError, type WorkerRunner } from '../worker/runner.ts';
import { listSourceHotspots } from './hotspot-service.ts';
import {
  extractClipCaptionChunks,
  formatTimestampedTranscript,
  snapClipToSentenceBoundaries,
  type TranscriptWord,
} from '../domain/clip-boundaries.ts';


const PRESET_ROTATION: Array<{ preset: VisualPreset; accentColor: string; label: string }> = [
  { preset: 'bold-pop', accentColor: '#FACC15', label: 'bold-pop active-word captions' },
  { preset: 'clean-box', accentColor: '#38BDF8', label: 'clean-box pill captions + top hook' },
  { preset: 'split-focus', accentColor: '#6366F1', label: 'split-focus center-crop + lower-third' },
];

export interface TriggerClipGenerationInput {
  db: AutoClipDb;
  worker: WorkerRunner;
  bountyId: string;
  sourceAssetId: string;
  clipCount?: number;
  versionsPerClip?: number;
}

export function triggerClipGeneration(input: TriggerClipGenerationInput): { jobId: string } {
  const { db, worker, bountyId, sourceAssetId } = input;
  const clipCount = Math.max(1, Math.min(10, Math.round(input.clipCount ?? 3)));
  const versionsPerClip = Math.max(1, Math.min(3, Math.round(input.versionsPerClip ?? 2)));

  const bounty = db.db
    .prepare(`SELECT id, status FROM bounties WHERE id = ?`)
    .get(bountyId) as { id: string; status: string } | undefined;
  if (!bounty) throw new Error(`Bounty not found: ${bountyId}`);
  if (bounty.status !== 'active') {
    throw new Error(`Cannot generate clips while Bounty "${bountyId}" is "${bounty.status}".`);
  }

  const asset = db.db
    .prepare(`SELECT id, bounty_id FROM source_assets WHERE id = ? AND bounty_id = ?`)
    .get(sourceAssetId, bountyId);
  if (!asset) throw new Error(`Source Asset "${sourceAssetId}" not found for Bounty "${bountyId}".`);

  const nowMs = worker.adapters.clock.nowMs();
  const jobId = `job_dl_${sourceAssetId}_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
  db.enqueueJob({
    id: jobId,
    lane: 'download',
    payload: { bountyId, sourceAssetId, clipCount, versionsPerClip },
    nowMs,
  });
  worker.emitEvent('state.changed', { reason: 'clip_generation.queued', bountyId, sourceAssetId, jobId });
  return { jobId };
}

export function retryFailedRender(params: {
  db: AutoClipDb;
  worker: WorkerRunner;
  clipVersionId: string;
}): { jobId: string } {
  const { db, worker, clipVersionId } = params;
  const row = db.db
    .prepare(
      `SELECT cv.id, cv.clip_id, cv.status, c.bounty_id, c.source_asset_id, b.status AS bounty_status
       FROM clip_versions cv
       JOIN clips c ON c.id = cv.clip_id
       JOIN bounties b ON b.id = c.bounty_id
       WHERE cv.id = ?`,
    )
    .get(clipVersionId) as
    | {
        id: string;
        clip_id: string;
        status: string;
        bounty_id: string;
        source_asset_id: string;
        bounty_status: string;
      }
    | undefined;

  if (!row) throw new Error(`Clip Version not found: ${clipVersionId}`);
  if (row.status !== 'render_failed') {
    throw new Error(`Clip Version "${clipVersionId}" is "${row.status}", not "render_failed".`);
  }
  if (row.bounty_status !== 'active') {
    throw new Error(`Cannot retry render while Bounty "${row.bounty_id}" is "${row.bounty_status}".`);
  }

  db.db
    .prepare(`UPDATE clip_versions SET status = 'rendering', error_message = NULL WHERE id = ?`)
    .run(clipVersionId);

  const nowMs = worker.adapters.clock.nowMs();
  const jobId = `job_render_retry_${clipVersionId}_${nowMs}`;
  db.enqueueJob({
    id: jobId,
    lane: 'render',
    payload: {
      clipVersionId,
      clipId: row.clip_id,
      bountyId: row.bounty_id,
      sourceAssetId: row.source_asset_id,
    },
    nowMs,
  });
  worker.emitEvent('state.changed', { reason: 'render.retried', clipVersionId, jobId });
  return { jobId };
}

export function unlockClipDedup(params: {
  db: AutoClipDb;
  worker: WorkerRunner;
  clipId: string;
}): void {
  const res = params.db.db
    .prepare(`UPDATE clips SET dedup_unlocked = 1 WHERE id = ?`)
    .run(params.clipId);
  if (Number(res.changes) === 0) throw new Error(`Clip not found: ${params.clipId}`);
  params.worker.emitEvent('state.changed', { reason: 'clip.dedup_unlocked', clipId: params.clipId });
}

export function registerClipPipelineHandlers(worker: WorkerRunner): void {
  const paths = mediaPaths(worker.mediaRoot);

  // Stage 1: Phase 1 audio-only download
  worker.registerHandler('download', async (job, ctx) => {
    const payload = JSON.parse(job.payloadJson) as {
      bountyId: string;
      sourceAssetId: string;
      clipCount: number;
      versionsPerClip: number;
    };
    const asset = ctx.db.db
      .prepare(`SELECT id, source_url, local_video_path FROM source_assets WHERE id = ?`)
      .get(payload.sourceAssetId) as
      | { id: string; source_url: string | null; local_video_path: string | null }
      | undefined;
    if (!asset) throw new JobExecutionError(`Source Asset not found: ${payload.sourceAssetId}`, 'permanent');

    const sourceInput = asset.source_url ?? asset.local_video_path;
    if (!sourceInput) throw new JobExecutionError('Source Asset has neither source_url nor local_video_path', 'permanent');

    const audioOut = paths.sourceAudio(asset.id);
    const { durationSec } = await ctx.adapters.mediaDownloader.downloadAudio(sourceInput, audioOut);

    ctx.db.db
      .prepare(`UPDATE source_assets SET local_audio_path = ?, duration_sec = ? WHERE id = ?`)
      .run(audioOut, durationSec, asset.id);

    const nowMs = ctx.adapters.clock.nowMs();
    ctx.db.enqueueJob({
      id: `job_trans_${asset.id}_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      lane: 'transcribe',
      payload,
      nowMs,
    });
  });

  // Stage 2: Local GPU transcription (@remotion/whisper-webgpu)
  worker.registerHandler('transcribe', async (job, ctx) => {
    const payload = JSON.parse(job.payloadJson) as {
      bountyId: string;
      sourceAssetId: string;
      clipCount: number;
      versionsPerClip: number;
    };
    const asset = ctx.db.db
      .prepare(`SELECT id, local_audio_path FROM source_assets WHERE id = ?`)
      .get(payload.sourceAssetId) as { id: string; local_audio_path: string | null } | undefined;
    if (!asset?.local_audio_path) {
      throw new JobExecutionError(`Audio file missing for Source Asset: ${payload.sourceAssetId}`, 'permanent');
    }

    const result = await ctx.adapters.transcriber.transcribeAudio(asset.local_audio_path);
    const transcriptPath = paths.sourceTranscript(asset.id);
    await fs.mkdir(path.dirname(transcriptPath), { recursive: true });
    await fs.writeFile(transcriptPath, JSON.stringify(result), 'utf8');

    ctx.db.db
      .prepare(`UPDATE source_assets SET transcript_path = ? WHERE id = ?`)
      .run(transcriptPath, asset.id);

    const nowMs = ctx.adapters.clock.nowMs();
    ctx.db.enqueueJob({
      id: `job_llm_${asset.id}_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      lane: 'llm_select',
      payload,
      nowMs,
    });
  });

  // Stage 3: Gemini highlight selection + Two-layer deduplication + 3×2 Clip Versions
  worker.registerHandler('llm_select', async (job, ctx) => {
    const payload = JSON.parse(job.payloadJson) as {
      bountyId: string;
      sourceAssetId: string;
      clipCount: number;
      versionsPerClip: number;
    };
    const bounty = ctx.db.db
      .prepare(`SELECT id, status, rules_json FROM bounties WHERE id = ?`)
      .get(payload.bountyId) as { id: string; status: string; rules_json: string } | undefined;
    if (!bounty || bounty.status !== 'active') {
      throw new JobExecutionError(`Bounty "${payload.bountyId}" is not active`, 'permanent');
    }

    const asset = ctx.db.db
      .prepare(`SELECT id, transcript_path FROM source_assets WHERE id = ?`)
      .get(payload.sourceAssetId) as { id: string; transcript_path: string | null } | undefined;
    if (!asset?.transcript_path) {
      throw new JobExecutionError(`Transcript missing for Source Asset: ${payload.sourceAssetId}`, 'permanent');
    }

    const rawTranscript = JSON.parse(await fs.readFile(asset.transcript_path, 'utf8')) as {
      words: TranscriptWord[];
    };
    const transcriptText =
      formatTimestampedTranscript(rawTranscript.words) ||
      rawTranscript.words.map((w) => w.word).join(' ');

    const rules = JSON.parse(bounty.rules_json) as Record<string, unknown> & {
      minSec?: number;
      maxSec?: number;
    };
    const minSec = Number(rules.minSec ?? 15);
    const maxSec = Number(rules.maxSec ?? 60);

    // Feed non-excluded Source Hotspots (pinned first, then highest engagement score) into LLM prompt
    const activeHotspots = listSourceHotspots(ctx.db, payload.sourceAssetId)
      .filter((h) => !h.excluded)
      .slice(0, 12);
    const enrichedRulesJson =
      activeHotspots.length > 0
        ? JSON.stringify({
            ...rules,
            priorityHotspots: activeHotspots.map((h) => ({
              startSec: h.startSec,
              endSec: h.endSec,
              pinned: h.pinned,
              signalType: h.signalType,
              score: h.score,
              sampleComment: h.sampleComment,
            })),
          })
        : bounty.rules_json;

    const candidates = await ctx.adapters.llmSelector.selectClips({
      transcript: transcriptText,
      rulesJson: enrichedRulesJson,
      count: payload.clipCount,
      context: { bountyId: payload.bountyId },
    });

    // Load ALL existing Clips in this Bounty (active, published, rejected) for two-layer dedup
    const existingRows = ctx.db.db
      .prepare(`SELECT id, source_asset_id, start_ms, end_ms, transcript, status, dedup_unlocked FROM clips WHERE bounty_id = ?`)
      .all(payload.bountyId) as Array<{
      id: string;
      source_asset_id: string;
      start_ms: number;
      end_ms: number;
      transcript: string;
      status: 'active' | 'published' | 'rejected';
      dedup_unlocked: number;
    }>;

    const existingDomainClips: DomainClip[] = existingRows.map((r) => ({
      id: r.id,
      sourceAssetId: r.source_asset_id,
      startMs: r.start_ms,
      endMs: r.end_ms,
      transcript: r.transcript,
      status: r.status,
      dedupUnlocked: Boolean(r.dedup_unlocked),
      versions: [],
    }));

    const nowMs = ctx.adapters.clock.nowMs();
    const nowIso = new Date(nowMs).toISOString();

    let acceptedCount = 0;
    for (let i = 0; i < candidates.length; i++) {
      const rawCand = candidates[i];
      if (rawCand.startMs < 0 || rawCand.endMs <= rawCand.startMs) continue;
      const snapped = snapClipToSentenceBoundaries({
        startMs: rawCand.startMs,
        endMs: rawCand.endMs,
        words: rawTranscript.words,
        minSec,
        maxSec,
      });
      const cand = {
        ...rawCand,
        startMs: snapped.startMs,
        endMs: snapped.endMs,
        transcript: snapped.transcript || rawCand.transcript,
      };
      const durSec = (cand.endMs - cand.startMs) / 1000;
      if (durSec < minSec || durSec > maxSec) continue;

      const dedup = checkGenerationDedup(
        {
          sourceAssetId: payload.sourceAssetId,
          startMs: cand.startMs,
          endMs: cand.endMs,
          transcript: cand.transcript,
        },
        existingDomainClips,
      );
      if (dedup.duplicate) continue;

      const clipId = `clip_${nowMs}_${acceptedCount}_${Math.random().toString(36).slice(2, 5)}`;
      ctx.db.insertClip({
        id: clipId,
        bountyId: payload.bountyId,
        sourceAssetId: payload.sourceAssetId,
        startMs: cand.startMs,
        endMs: cand.endMs,
        transcript: cand.transcript,
        status: 'active',
        createdAt: nowIso,
      });

      existingDomainClips.push({
        id: clipId,
        sourceAssetId: payload.sourceAssetId,
        startMs: cand.startMs,
        endMs: cand.endMs,
        transcript: cand.transcript,
        status: 'active',
        dedupUnlocked: false,
        versions: [],
      });

      const captions = extractClipCaptionChunks(rawTranscript.words, cand.startMs, cand.endMs);
      for (let vIdx = 0; vIdx < payload.versionsPerClip; vIdx++) {
        const style = PRESET_ROTATION[vIdx % PRESET_ROTATION.length];
        const verId = `${clipId}_v${vIdx + 1}`;
        const recipeJson = JSON.stringify({
          startMs: cand.startMs,
          endMs: cand.endMs,
          hook: cand.hook,
          preset: style.preset,
          accentColor: style.accentColor,
          fontSize: 'lg',
          showHookBanner: true,
          captions,
        });

        ctx.db.insertClipVersion({
          id: verId,
          clipId,
          versionNumber: vIdx + 1,
          parentVersionId: null,
          kind: 'initial',
          status: 'rendering',
          recipeJson,
          changeSummary: `Initial v${vIdx + 1} (${style.label})`,
          createdAt: nowIso,
        });

        ctx.db.enqueueJob({
          id: `job_render_${verId}_${nowMs}`,
          lane: 'render',
          payload: {
            clipVersionId: verId,
            clipId,
            bountyId: payload.bountyId,
            sourceAssetId: payload.sourceAssetId,
          },
          nowMs,
        });
      }

      acceptedCount++;
    }
  });

  // Stage 4: Phase 2 padded section download + Remotion NVENC 9:16 render
  worker.registerHandler('render', async (job, ctx) => {
    const payload = JSON.parse(job.payloadJson) as {
      clipVersionId: string;
      clipId: string;
      bountyId: string;
      sourceAssetId: string;
    };

    const row = ctx.db.db
      .prepare(
        `SELECT cv.id, cv.recipe_json, c.status AS clip_status, sa.source_url, sa.local_video_path, sa.transcript_path
         FROM clip_versions cv
         JOIN clips c ON c.id = cv.clip_id
         JOIN source_assets sa ON sa.id = c.source_asset_id
         WHERE cv.id = ?`,
      )
      .get(payload.clipVersionId) as
      | {
          id: string;
          recipe_json: string;
          clip_status: string;
          source_url: string | null;
          local_video_path: string | null;
          transcript_path: string | null;
        }
      | undefined;

    if (!row) throw new JobExecutionError(`Clip Version not found: ${payload.clipVersionId}`, 'permanent');
    if (row.clip_status === 'rejected') {
      ctx.db.db
        .prepare(`UPDATE clip_versions SET status = 'rejected' WHERE id = ?`)
        .run(payload.clipVersionId);
      return;
    }

    const recipe = JSON.parse(row.recipe_json) as { startMs: number; endMs: number };
    const sourceInput = row.source_url ?? row.local_video_path;
    if (!sourceInput) {
      throw new JobExecutionError('Missing source media path/URL', 'permanent');
    }

    const sectionPath = path.join(
      paths.sourceDir(payload.sourceAssetId),
      'sections',
      `${payload.clipVersionId}.mp4`,
    );
    const outPath = paths.versionVideo(payload.clipId, payload.clipVersionId);

    try {
      const startSec = recipe.startMs / 1000;
      const endSec = recipe.endMs / 1000;
      const sectionLeadInSec = Math.min(5, Math.max(0, startSec));
      await ctx.adapters.mediaDownloader.downloadSection(
        sourceInput,
        startSec,
        endSec,
        sectionPath,
      );
      const parsedRecipe = JSON.parse(row.recipe_json) as Record<string, unknown>;
      if (!Array.isArray(parsedRecipe.captions) && row.transcript_path) {
        try {
          const rawT = JSON.parse(await fs.readFile(row.transcript_path, 'utf8')) as {
            words?: TranscriptWord[];
          };
          if (Array.isArray(rawT.words) && rawT.words.length > 0) {
            parsedRecipe.captions = extractClipCaptionChunks(rawT.words, recipe.startMs, recipe.endMs);
          }
        } catch {
          // Captions optional if transcript file was cleaned up
        }
      }
      parsedRecipe.trimStartSec = sectionLeadInSec;
      await ctx.adapters.clipRenderer.renderVersion({
        recipeJson: JSON.stringify(parsedRecipe),
        sourceSectionPath: sectionPath,
        outPath,
      });

      if (await ctx.adapters.mediaStorage.isConnected()) {
        const uploaded = await ctx.adapters.mediaStorage.uploadClipFile({
          localPath: outPath,
          key: `versions/${payload.clipId}/${payload.clipVersionId}.mp4`,
        });
        // Also remove temporary downloaded section clip from local disk
        await fs.unlink(sectionPath).catch(() => undefined);
        ctx.db.db
          .prepare(
            `UPDATE clip_versions
             SET status = 'pending_approval',
                 video_path = CASE WHEN ? = 1 THEN NULL ELSE ? END,
                 cloud_storage_key = ?,
                 cloud_storage_url = ?,
                 error_message = NULL
             WHERE id = ?`,
          )
          .run(uploaded.deletedLocal ? 1 : 0, outPath, uploaded.key, uploaded.url, payload.clipVersionId);
      } else {
        ctx.db.db
          .prepare(
            `UPDATE clip_versions SET status = 'pending_approval', video_path = ?, error_message = NULL WHERE id = ?`,
          )
          .run(outPath, payload.clipVersionId);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      ctx.db.db
        .prepare(`UPDATE clip_versions SET status = 'render_failed', error_message = ? WHERE id = ?`)
        .run(msg, payload.clipVersionId);
      throw new JobExecutionError(msg, 'permanent');
    }
  });
}
