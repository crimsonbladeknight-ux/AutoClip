import fs from 'node:fs';
import type { AutoClipDb } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import type { WorkerRunner } from '../worker/runner.ts';
import { mediaPaths } from '../infra/schema.ts';
import {
  selectExpiredMediaIds,
  type RetentionAsset,
} from '../infra/quota-and-jobs.ts';

export interface SynthesizeCommentsResult {
  clipId: string;
  clipVersionId: string;
  versionNumber: number;
  commentsFetched: number;
  jobId: string;
  changeSummary: string;
}

export async function synthesizeViewerCommentRevision(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
  worker: WorkerRunner;
  publicationId: string;
  maxPages?: number;
}): Promise<SynthesizeCommentsResult> {
  const { db, adapters, worker, publicationId } = params;
  const maxPages = Math.max(1, Math.min(2, Math.round(params.maxPages ?? 2)));

  const row = db.db
    .prepare(
      `SELECT p.id AS pub_id, p.status AS pub_status, p.youtube_video_id,
              p.bounty_id, p.clip_id, p.clip_version_id,
              b.status AS bounty_status,
              c.status AS clip_status, c.source_asset_id,
              cv.recipe_json
       FROM publications p
       JOIN bounties b ON b.id = p.bounty_id
       JOIN clips c ON c.id = p.clip_id
       JOIN clip_versions cv ON cv.id = p.clip_version_id
       WHERE p.id = ?`,
    )
    .get(publicationId) as
    | {
        pub_id: string;
        pub_status: string;
        youtube_video_id: string | null;
        bounty_id: string;
        clip_id: string;
        clip_version_id: string;
        bounty_status: string;
        clip_status: string;
        source_asset_id: string;
        recipe_json: string;
      }
    | undefined;

  if (!row) throw new Error(`Publication not found: ${publicationId}`);
  if (row.pub_status !== 'published' || !row.youtube_video_id) {
    throw new Error(
      `Cannot synthesize YouTube comments on non-published or draft Publication "${publicationId}".`,
    );
  }
  if (row.bounty_status !== 'active') {
    throw new Error(
      `Cannot synthesize revision while Bounty "${row.bounty_id}" is "${row.bounty_status}".`,
    );
  }
  if (row.clip_status === 'rejected') {
    throw new Error(`Cannot synthesize revision on rejected Clip "${row.clip_id}".`);
  }

  const nowMs = adapters.clock.nowMs();
  if (!db.tryConsumeQuota('yt_comment_sync', nowMs, maxPages)) {
    throw new Error(
      'YouTube comment sync daily quota cap reached (1,000/day comment cap or 9,000/day shared cap, resets midnight PT).',
    );
  }

  const comments = await adapters.youtubeStats.listComments(row.youtube_video_id, maxPages);
  if (comments.length === 0) {
    throw new Error(`No YouTube viewer comments found on video "${row.youtube_video_id}".`);
  }

  const nowIso = new Date(nowMs).toISOString();
  for (let i = 0; i < comments.length; i++) {
    db.insertRevisionComment({
      id: `rc_yt_${nowMs}_${i}_${Math.random().toString(36).slice(2, 5)}`,
      clipVersionId: row.clip_version_id,
      source: 'youtube_viewer',
      timestampSec: null,
      text: comments[i].text,
      createdAt: nowIso,
    });
  }

  const patched = await adapters.llmSelector.patchRecipe({
    currentRecipeJson: row.recipe_json,
    comments: comments.map((c) => c.text),
    context: {
      bountyId: row.bounty_id,
      clipId: row.clip_id,
      clipVersionId: row.clip_version_id,
    },
  });

  const parsedRecipe = JSON.parse(patched.patchedRecipeJson) as Record<string, unknown>;
  const startMs = Math.max(0, Number(parsedRecipe.startMs ?? 0));
  const endMs = Math.max(startMs + 1000, Number(parsedRecipe.endMs ?? startMs + 15000));
  const normalizedRecipeJson = JSON.stringify({ ...parsedRecipe, startMs, endMs });

  const maxRow = db.db
    .prepare(`SELECT COALESCE(MAX(version_number), 0) AS max_v FROM clip_versions WHERE clip_id = ?`)
    .get(row.clip_id) as { max_v: number };
  const verNum = Number(maxRow.max_v) + 1;
  const newVerId = `${row.clip_id}_v${verNum}`;

  db.insertClipVersion({
    id: newVerId,
    clipId: row.clip_id,
    versionNumber: verNum,
    parentVersionId: row.clip_version_id,
    kind: 'viewer_comment_revision',
    status: 'rendering',
    recipeJson: normalizedRecipeJson,
    changeSummary: `From ${comments.length} YouTube viewer comment(s): ${patched.changeSummary}`,
    createdAt: nowIso,
  });

  const jobId = `job_render_ytc_${newVerId}_${nowMs}`;
  db.enqueueJob({
    id: jobId,
    lane: 'render',
    payload: {
      clipVersionId: newVerId,
      clipId: row.clip_id,
      bountyId: row.bounty_id,
      sourceAssetId: row.source_asset_id,
    },
    nowMs,
  });

  worker.emitEvent('state.changed', {
    reason: 'clip_version.viewer_comment_revision_queued',
    publicationId,
    clipId: row.clip_id,
    clipVersionId: newVerId,
    jobId,
  });

  return {
    clipId: row.clip_id,
    clipVersionId: newVerId,
    versionNumber: verNum,
    commentsFetched: comments.length,
    jobId,
    changeSummary: patched.changeSummary,
  };
}

export interface DiskCleanupResult {
  deletedCount: number;
  freedBytes: number;
  deletedPaths: string[];
}

/**
 * Prunes expired local media files according to Ticket 10 retention windows:
 * - raw source video: 7d post-settlement (only when Bounty is not active/paused)
 * - published MP4s: 30d
 * - unselected MP4s: 7d
 * - draft export MP4s: 14d
 * Always preserves immutable Clip Recipes (`recipe_json`) and transcripts (`transcript.json`).
 */
export function runDiskRetentionCleanup(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
  worker: WorkerRunner;
  mediaRoot: string;
}): DiskCleanupResult {
  const { db, adapters, worker, mediaRoot } = params;
  const nowMs = adapters.clock.nowMs();
  const paths = mediaPaths(mediaRoot);

  const candidates: RetentionAsset[] = [];
  const fileLookup = new Map<
    string,
    { filePath: string; table: 'source_assets' | 'clip_versions' | 'draft_export'; rowId: string }
  >();

  // 1. Raw source videos (7d after Bounty update/settlement when Bounty is archived/budget_exhausted)
  const rawAssets = db.db
    .prepare(
      `SELECT sa.id, sa.local_video_path, b.status AS bounty_status, b.updated_at AS bounty_updated_at
       FROM source_assets sa
       JOIN bounties b ON b.id = sa.bounty_id
       WHERE sa.local_video_path IS NOT NULL`,
    )
    .all() as Array<{
    id: string;
    local_video_path: string;
    bounty_status: string;
    bounty_updated_at: string;
  }>;

  for (const r of rawAssets) {
    const key = `raw:${r.id}`;
    candidates.push({
      id: key,
      kind: 'raw_source_video',
      bountyActiveOrPaused: r.bounty_status === 'active' || r.bounty_status === 'paused',
      settledAtMs: Date.parse(r.bounty_updated_at),
    });
    fileLookup.set(key, {
      filePath: r.local_video_path,
      table: 'source_assets',
      rowId: r.id,
    });
  }

  // 2. Rendered Clip Version MP4s (published: 30d; unselected/rejected/pending: 7d)
  const versionRows = db.db
    .prepare(`SELECT id, status, video_path, created_at FROM clip_versions WHERE video_path IS NOT NULL`)
    .all() as Array<{ id: string; status: string; video_path: string; created_at: string }>;

  for (const v of versionRows) {
    const key = `ver:${v.id}`;
    const isPublished = v.status === 'published';
    candidates.push({
      id: key,
      kind: isPublished ? 'published_version_mp4' : 'unselected_version_mp4',
      settledAtMs: Date.parse(v.created_at),
    });
    fileLookup.set(key, {
      filePath: v.video_path,
      table: 'clip_versions',
      rowId: v.id,
    });
  }

  // 3. Draft export MP4s (14d)
  const draftPubs = db.db
    .prepare(`SELECT id, published_at FROM publications WHERE status = 'exported_for_draft'`)
    .all() as Array<{ id: string; published_at: string | null }>;

  for (const p of draftPubs) {
    const draftFile = paths.draftExport(p.id);
    if (!fs.existsSync(draftFile)) continue;
    const key = `draft:${p.id}`;
    const settledAtMs = p.published_at
      ? Date.parse(p.published_at)
      : fs.statSync(draftFile).mtimeMs;
    candidates.push({
      id: key,
      kind: 'draft_export_mp4',
      settledAtMs,
    });
    fileLookup.set(key, {
      filePath: draftFile,
      table: 'draft_export',
      rowId: p.id,
    });
  }

  const expiredIds = selectExpiredMediaIds(candidates, nowMs);
  const deletedPaths: string[] = [];
  let freedBytes = 0;

  for (const id of expiredIds) {
    const meta = fileLookup.get(id);
    if (!meta) continue;
    if (fs.existsSync(meta.filePath)) {
      const stat = fs.statSync(meta.filePath);
      fs.unlinkSync(meta.filePath);
      freedBytes += stat.size;
      deletedPaths.push(meta.filePath);
    }
    if (meta.table === 'source_assets') {
      db.db
        .prepare(`UPDATE source_assets SET local_video_path = NULL WHERE id = ?`)
        .run(meta.rowId);
    } else if (meta.table === 'clip_versions') {
      db.db
        .prepare(`UPDATE clip_versions SET video_path = NULL WHERE id = ?`)
        .run(meta.rowId);
    }
  }

  worker.emitEvent('state.changed', {
    reason: 'retention.cleanup_completed',
    deletedCount: deletedPaths.length,
    freedBytes,
  });

  return {
    deletedCount: deletedPaths.length,
    freedBytes,
    deletedPaths,
  };
}
