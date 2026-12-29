import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AutoClipDb } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import { mediaPaths } from '../infra/schema.ts';
import {
  jaccardSimilarity,
  TRANSCRIPT_SIM_THRESHOLD,
} from '../domain/clip-state-machine.ts';
import { YouTubeApiError } from '../adapters/youtube.ts';
import type { GoogleDriveCloudStorageAdapter } from '../adapters/google-drive-storage.ts';
import { enqueueSubmissionForPublication } from './submission-service.ts';

export interface PreUploadGuardInput {
  clipId: string;
  clipVersionId: string;
  channelId: string;
  confirmCrossChannel?: boolean;
  overrideUnlinked?: boolean;
}

export interface PreUploadGuardWarning {
  code: 'unlinked_channel' | 'cross_channel_duplicate' | 'cross_channel_near_duplicate';
  message: string;
  confirmed: boolean;
}

export interface PreUploadGuardResult {
  ok: boolean;
  mode: 'youtube_upload' | 'export_draft';
  hardBlockCode:
    | null
    | 'not_found'
    | 'clip_rejected'
    | 'version_not_approvable'
    | 'bounty_inactive'
    | 'same_channel_duplicate';
  hardBlockMessage: string | null;
  warnings: PreUploadGuardWarning[];
}

interface BountyRow {
  id: string;
  name: string;
  status: string;
  pre_post_review: number;
  rules_json: string;
}

interface ClipRow {
  id: string;
  bounty_id: string;
  source_asset_id: string;
  transcript: string;
  status: string;
}

interface VersionRow {
  id: string;
  clip_id: string;
  status: string;
  recipe_json: string;
  video_path: string | null;
}

interface ChannelRow {
  id: string;
  name: string;
  linked_to_content_rewards: number;
  token_ref: string;
}

interface PubRow {
  id: string;
  clip_id: string;
  channel_id: string;
  status: string;
}

export function evaluatePreUploadGuards(
  db: AutoClipDb,
  input: PreUploadGuardInput,
): PreUploadGuardResult {
  const clip = db.db
    .prepare(`SELECT id, bounty_id, source_asset_id, transcript, status FROM clips WHERE id = ?`)
    .get(input.clipId) as ClipRow | undefined;
  const ver = db.db
    .prepare(`SELECT id, clip_id, status, recipe_json, video_path FROM clip_versions WHERE id = ? AND clip_id = ?`)
    .get(input.clipVersionId, input.clipId) as VersionRow | undefined;
  const channel = db.db
    .prepare(`SELECT id, name, linked_to_content_rewards, token_ref FROM channels WHERE id = ?`)
    .get(input.channelId) as ChannelRow | undefined;

  if (!clip || !ver || !channel) {
    return {
      ok: false,
      mode: 'youtube_upload',
      hardBlockCode: 'not_found',
      hardBlockMessage: 'Clip, Clip Version, or Channel not found.',
      warnings: [],
    };
  }

  const bounty = db.db
    .prepare(`SELECT id, name, status, pre_post_review, rules_json FROM bounties WHERE id = ?`)
    .get(clip.bounty_id) as BountyRow | undefined;
  if (!bounty) {
    return {
      ok: false,
      mode: 'youtube_upload',
      hardBlockCode: 'not_found',
      hardBlockMessage: 'Parent Bounty not found.',
      warnings: [],
    };
  }

  const mode: 'youtube_upload' | 'export_draft' =
    bounty.pre_post_review === 1 ? 'export_draft' : 'youtube_upload';

  if (clip.status === 'rejected') {
    return {
      ok: false,
      mode,
      hardBlockCode: 'clip_rejected',
      hardBlockMessage: 'Clip is rejected and cannot be published.',
      warnings: [],
    };
  }

  if (ver.status !== 'pending_approval' && ver.status !== 'upload_failed') {
    return {
      ok: false,
      mode,
      hardBlockCode: 'version_not_approvable',
      hardBlockMessage: `Clip Version status '${ver.status}' is not eligible for approval.`,
      warnings: [],
    };
  }

  if (bounty.status !== 'active') {
    return {
      ok: false,
      mode,
      hardBlockCode: 'bounty_inactive',
      hardBlockMessage: `Bounty '${bounty.name}' is '${bounty.status}' — uploads are blocked until active.`,
      warnings: [],
    };
  }

  // Same-Channel hard-block ONLY matches uploading/published (upload_failed may retry)
  const sameChannelActive = db.db
    .prepare(
      `SELECT id, clip_id, channel_id, status FROM publications
       WHERE clip_id = ? AND channel_id = ? AND status IN ('uploading', 'published')`,
    )
    .get(input.clipId, input.channelId) as PubRow | undefined;

  if (sameChannelActive) {
    return {
      ok: false,
      mode,
      hardBlockCode: 'same_channel_duplicate',
      hardBlockMessage: `Hard-blocked: Clip '${clip.id}' is already ${sameChannelActive.status} on Channel '${channel.name}'.`,
      warnings: [],
    };
  }

  const warnings: PreUploadGuardWarning[] = [];

  if (mode === 'youtube_upload' && channel.linked_to_content_rewards !== 1) {
    warnings.push({
      code: 'unlinked_channel',
      message: `Channel '${channel.name}' is not linked to Content Rewards.`,
      confirmed: Boolean(input.overrideUnlinked),
    });
  }

  // Cross-Channel duplicate: same Clip on another Channel
  const otherChannelSameClip = db.db
    .prepare(
      `SELECT id FROM publications
       WHERE clip_id = ? AND channel_id != ? AND status IN ('uploading', 'published')`,
    )
    .get(input.clipId, input.channelId);

  if (otherChannelSameClip) {
    warnings.push({
      code: 'cross_channel_duplicate',
      message: `Clip '${clip.id}' was already uploaded to another Channel.`,
      confirmed: Boolean(input.confirmCrossChannel),
    });
  } else {
    // Cross-Channel near-duplicate transcript (> 0.75) from same Source Asset
    const siblingClips = db.db
      .prepare(
        `SELECT DISTINCT c.id, c.transcript
         FROM clips c
         JOIN publications p ON p.clip_id = c.id
         WHERE c.source_asset_id = ? AND c.id != ? AND p.channel_id != ? AND p.status IN ('uploading', 'published')`,
      )
      .all(clip.source_asset_id, clip.id, input.channelId) as Array<{
      id: string;
      transcript: string;
    }>;
    const nearDup = siblingClips.find(
      (sib) => jaccardSimilarity(clip.transcript, sib.transcript) > TRANSCRIPT_SIM_THRESHOLD,
    );
    if (nearDup) {
      warnings.push({
        code: 'cross_channel_near_duplicate',
        message: `Near-duplicate Clip '${nearDup.id}' from the same Source Asset was already uploaded to another Channel.`,
        confirmed: Boolean(input.confirmCrossChannel),
      });
    }
  }

  const unconfirmed = warnings.some((w) => !w.confirmed);
  return {
    ok: !unconfirmed,
    mode,
    hardBlockCode: null,
    hardBlockMessage: null,
    warnings,
  };
}

export async function approveAndQueuePublish(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
  mediaRoot: string;
  input: PreUploadGuardInput;
}): Promise<
  | { ok: false; guard: PreUploadGuardResult }
  | {
      ok: true;
      mode: 'export_draft' | 'youtube_upload';
      publicationId: string;
      exportPath?: string;
      jobId?: string;
    }
> {
  const { db, adapters, mediaRoot, input } = params;
  const guard = evaluatePreUploadGuards(db, input);
  if (!guard.ok) {
    return { ok: false, guard };
  }

  const clip = db.db
    .prepare(`SELECT id, bounty_id FROM clips WHERE id = ?`)
    .get(input.clipId) as { id: string; bounty_id: string };
  const ver = db.db
    .prepare(`SELECT id, video_path FROM clip_versions WHERE id = ?`)
    .get(input.clipVersionId) as { id: string; video_path: string | null };

  const nowMs = adapters.clock.nowMs();
  const nowIso = new Date(nowMs).toISOString();
  const publicationId = `pub_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;

  if (guard.mode === 'export_draft') {
    const outPath = mediaPaths(mediaRoot).draftExport(publicationId);
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    if (ver.video_path) {
      await fs.copyFile(ver.video_path, outPath);
    } else {
      await fs.writeFile(outPath, '');
    }

    db.insertPublication({
      id: publicationId,
      bountyId: clip.bounty_id,
      clipId: input.clipId,
      clipVersionId: input.clipVersionId,
      channelId: input.channelId,
      status: 'exported_for_draft',
      youtubeVideoId: null,
      publishedAt: nowIso,
    });
    db.db
      .prepare(`UPDATE clip_versions SET status = 'published' WHERE id = ?`)
      .run(input.clipVersionId);

    return { ok: true, mode: 'export_draft', publicationId, exportPath: outPath };
  }

  db.insertPublication({
    id: publicationId,
    bountyId: clip.bounty_id,
    clipId: input.clipId,
    clipVersionId: input.clipVersionId,
    channelId: input.channelId,
    status: 'uploading',
    youtubeVideoId: null,
  });
  db.db
    .prepare(`UPDATE clip_versions SET status = 'uploading', error_message = NULL WHERE id = ?`)
    .run(input.clipVersionId);

  const jobId = `job_upload_${publicationId}`;
  db.enqueueJob({
    id: jobId,
    lane: 'upload',
    channelId: input.channelId,
    payload: {
      publicationId,
      clipId: input.clipId,
      clipVersionId: input.clipVersionId,
      channelId: input.channelId,
    },
    nowMs,
  });

  return { ok: true, mode: 'youtube_upload', publicationId, jobId };
}

export async function executeUploadJob(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
  googleDrive?: GoogleDriveCloudStorageAdapter;
  mediaRoot?: string;
  payload: {
    publicationId: string;
    clipId: string;
    clipVersionId: string;
    channelId: string;
  };
}): Promise<{ ok: true; youtubeVideoId: string } | { ok: false; errorKind: 'transient' | 'quota_exhausted' | 'permanent'; message: string }> {
  const { db, adapters, googleDrive, mediaRoot, payload } = params;
  const nowMs = adapters.clock.nowMs();
  const nowIso = new Date(nowMs).toISOString();

  // Check midnight-PT yt_videos_insert quota (95/100 cap)
  const quotaOk = db.tryConsumeQuota('yt_videos_insert', nowMs, 1);
  if (!quotaOk) {
    return {
      ok: false,
      errorKind: 'quota_exhausted',
      message: 'Daily YouTube upload quota cap (95/100) reached; parked until midnight PT.',
    };
  }

  const channel = db.db
    .prepare(`SELECT id, token_ref FROM channels WHERE id = ?`)
    .get(payload.channelId) as { id: string; token_ref: string } | undefined;
  const ver = db.db
    .prepare(`SELECT id, recipe_json, video_path, cloud_storage_key FROM clip_versions WHERE id = ?`)
    .get(payload.clipVersionId) as
    | { id: string; recipe_json: string; video_path: string | null; cloud_storage_key: string | null }
    | undefined;
  const clip = db.db
    .prepare(`SELECT bounty_id FROM clips WHERE id = ?`)
    .get(payload.clipId) as { bounty_id: string } | undefined;
  const bounty = clip
    ? (db.db
        .prepare(`SELECT rules_json FROM bounties WHERE id = ?`)
        .get(clip.bounty_id) as { rules_json: string } | undefined)
    : undefined;

  if (!channel || !ver) {
    return { ok: false, errorKind: 'permanent', message: 'Channel or Clip Version missing for upload.' };
  }

  const recipe = JSON.parse(ver.recipe_json) as { hook?: string };
  const rules = bounty ? (JSON.parse(bounty.rules_json) as { requiredHashtags?: string[] }) : {};
  const title = (recipe.hook || `Clip ${payload.clipId}`).slice(0, 100);
  const description = (rules.requiredHashtags ?? []).join(' ');

  let uploadPath = ver.video_path ?? '';
  let tempFilePath: string | null = null;

  try {
    if (!uploadPath && ver.cloud_storage_key && googleDrive) {
      const tmpBase = mediaRoot ? path.join(mediaRoot, 'tmp') : os.tmpdir();
      tempFilePath = path.join(tmpBase, `upload_${payload.publicationId}_${nowMs}.mp4`);
      await googleDrive.downloadToTempFile(ver.cloud_storage_key, tempFilePath);
      uploadPath = tempFilePath;
    }

    const res = await adapters.youtubeUpload.uploadShort({
      channelTokenRef: channel.token_ref,
      videoPath: uploadPath,
      title,
      description,
      privacyStatus: 'public',
    });

    db.db
      .prepare(
        `UPDATE publications SET status = 'published', youtube_video_id = ?, published_at = ?, error_message = NULL WHERE id = ?`,
      )
      .run(res.youtubeVideoId, nowIso, payload.publicationId);
    db.db
      .prepare(`UPDATE clip_versions SET status = 'published', error_message = NULL WHERE id = ?`)
      .run(payload.clipVersionId);
    db.db
      .prepare(`UPDATE clips SET status = 'published' WHERE id = ?`)
      .run(payload.clipId);

    // Immediately enqueue highest-priority Content Rewards submission (skips legacy/draft cleanly)
    enqueueSubmissionForPublication({
      db,
      adapters,
      publicationId: payload.publicationId,
    });

    return { ok: true, youtubeVideoId: res.youtubeVideoId };
  } catch (err) {
    const errorKind = err instanceof YouTubeApiError ? err.errorKind : 'transient';
    const message = err instanceof Error ? err.message : String(err);

    db.db
      .prepare(`UPDATE publications SET status = 'upload_failed', error_message = ? WHERE id = ?`)
      .run(message, payload.publicationId);
    db.db
      .prepare(`UPDATE clip_versions SET status = 'upload_failed', error_message = ? WHERE id = ?`)
      .run(message, payload.clipVersionId);

    return { ok: false, errorKind, message };
  } finally {
    if (tempFilePath) {
      await fs.unlink(tempFilePath).catch(() => undefined);
    }
  }
}
