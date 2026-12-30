import type { AutoClipDb } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import type { WorkerRunner } from '../worker/runner.ts';
import type { VisualPreset } from '../domain/clip-state-machine.ts';

const PRESETS: VisualPreset[] = ['bold-pop', 'clean-box', 'split-focus'];

interface VersionContextRow {
  version_id: string;
  clip_id: string;
  version_number: number;
  recipe_json: string;
  clip_status: string;
  bounty_id: string;
  bounty_status: string;
  source_asset_id: string;
}

function loadVersionContext(db: AutoClipDb, clipVersionId: string): VersionContextRow {
  const row = db.db
    .prepare(
      `SELECT cv.id AS version_id, cv.clip_id, cv.version_number, cv.recipe_json,
              c.status AS clip_status, c.bounty_id, c.source_asset_id,
              b.status AS bounty_status
       FROM clip_versions cv
       JOIN clips c ON c.id = cv.clip_id
       JOIN bounties b ON b.id = c.bounty_id
       WHERE cv.id = ?`,
    )
    .get(clipVersionId) as VersionContextRow | undefined;
  if (!row) throw new Error(`Clip Version not found: ${clipVersionId}`);
  return row;
}

function nextVersionNumber(db: AutoClipDb, clipId: string): number {
  const row = db.db
    .prepare(`SELECT COALESCE(MAX(version_number), 0) AS max_v FROM clip_versions WHERE clip_id = ?`)
    .get(clipId) as { max_v: number };
  return Number(row.max_v) + 1;
}

export function addRevisionComment(params: {
  db: AutoClipDb;
  worker: WorkerRunner;
  clipVersionId: string;
  source: 'operator' | 'youtube_viewer';
  timestampSec: number | null;
  text: string;
}): { id: string } {
  const trimmed = params.text.trim();
  if (!trimmed) throw new Error('Revision Comment text cannot be empty');
  loadVersionContext(params.db, params.clipVersionId);

  const nowMs = params.worker.adapters.clock.nowMs();
  const id = `rc_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
  params.db.insertRevisionComment({
    id,
    clipVersionId: params.clipVersionId,
    source: params.source,
    timestampSec: params.timestampSec,
    text: trimmed,
    createdAt: new Date(nowMs).toISOString(),
  });
  params.worker.emitEvent('state.changed', {
    reason: 'revision_comment.added',
    clipVersionId: params.clipVersionId,
    commentId: id,
  });
  return { id };
}

export async function applyRevisionChanges(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
  worker: WorkerRunner;
  clipVersionId: string;
}): Promise<{ clipVersionId: string; versionNumber: number; jobId: string; changeSummary: string }> {
  const ctx = loadVersionContext(params.db, params.clipVersionId);
  if (ctx.bounty_status !== 'active') {
    throw new Error(`Cannot apply changes while Bounty "${ctx.bounty_id}" is "${ctx.bounty_status}".`);
  }
  if (ctx.clip_status === 'rejected') {
    throw new Error(`Cannot revise a rejected Clip ("${ctx.clip_id}").`);
  }

  const commentRows = params.db.db
    .prepare(`SELECT text FROM revision_comments WHERE clip_version_id = ? ORDER BY created_at ASC`)
    .all(params.clipVersionId) as Array<{ text: string }>;
  if (commentRows.length === 0) {
    throw new Error(`Add at least one Revision Comment to "${params.clipVersionId}" before applying changes.`);
  }

  const patched = await params.adapters.llmSelector.patchRecipe({
    currentRecipeJson: ctx.recipe_json,
    comments: commentRows.map((c) => c.text),
    context: {
      bountyId: ctx.bounty_id,
      clipId: ctx.clip_id,
      clipVersionId: ctx.version_id,
    },
  });

  const parsedRecipe = JSON.parse(patched.patchedRecipeJson) as Record<string, unknown>;
  const startMs = Math.max(0, Number(parsedRecipe.startMs ?? 0));
  const endMs = Math.max(startMs + 1000, Number(parsedRecipe.endMs ?? startMs + 15000));
  const normalizedRecipeJson = JSON.stringify({ ...parsedRecipe, startMs, endMs });

  const nowMs = params.adapters.clock.nowMs();
  const verNum = nextVersionNumber(params.db, ctx.clip_id);
  const newVerId = `${ctx.clip_id}_v${verNum}`;

  params.db.insertClipVersion({
    id: newVerId,
    clipId: ctx.clip_id,
    versionNumber: verNum,
    parentVersionId: ctx.version_id,
    kind: 'targeted_revision',
    status: 'rendering',
    recipeJson: normalizedRecipeJson,
    changeSummary: patched.changeSummary,
    createdAt: new Date(nowMs).toISOString(),
  });

  const jobId = `job_render_rev_${newVerId}_${nowMs}`;
  params.db.enqueueJob({
    id: jobId,
    lane: 'render',
    payload: {
      clipVersionId: newVerId,
      clipId: ctx.clip_id,
      bountyId: ctx.bounty_id,
      sourceAssetId: ctx.source_asset_id,
    },
    nowMs,
  });

  params.worker.emitEvent('state.changed', {
    reason: 'clip_version.revision_queued',
    clipId: ctx.clip_id,
    clipVersionId: newVerId,
    jobId,
  });

  return {
    clipVersionId: newVerId,
    versionNumber: verNum,
    jobId,
    changeSummary: patched.changeSummary,
  };
}

export function remakeClipVersion(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
  worker: WorkerRunner;
  clipVersionId: string;
  commentHint?: string;
}): { clipVersionId: string; versionNumber: number; jobId: string } {
  const ctx = loadVersionContext(params.db, params.clipVersionId);
  if (ctx.bounty_status !== 'active') {
    throw new Error(`Cannot re-make Clip while Bounty "${ctx.bounty_id}" is "${ctx.bounty_status}".`);
  }
  if (ctx.clip_status === 'rejected') {
    throw new Error(`Cannot re-make a rejected Clip ("${ctx.clip_id}").`);
  }

  const baseRecipe = JSON.parse(ctx.recipe_json) as Record<string, unknown>;
  const currentPreset = (baseRecipe.preset as VisualPreset | undefined) ?? 'bold-pop';
  const nextPreset = PRESETS[(PRESETS.indexOf(currentPreset) + 1) % PRESETS.length];
  const startMs = Math.max(0, Number(baseRecipe.startMs ?? 0) - 1000);
  const endMs = Math.max(startMs + 1000, Number(baseRecipe.endMs ?? startMs + 20000));

  const nextRecipe = {
    ...baseRecipe,
    startMs,
    endMs,
    preset: nextPreset,
    hook: params.commentHint?.trim()
      ? `Re-make: ${params.commentHint.trim().slice(0, 60)}`
      : `Fresh angle (${nextPreset})`,
  };

  const nowMs = params.adapters.clock.nowMs();
  const verNum = nextVersionNumber(params.db, ctx.clip_id);
  const newVerId = `${ctx.clip_id}_v${verNum}`;

  params.db.insertClipVersion({
    id: newVerId,
    clipId: ctx.clip_id,
    versionNumber: verNum,
    parentVersionId: ctx.version_id,
    kind: 'remake',
    status: 'rendering',
    recipeJson: JSON.stringify(nextRecipe),
    changeSummary: `Full Re-Make from v${ctx.version_number} (${nextPreset} preset, clamped startMs=${startMs}).`,
    createdAt: new Date(nowMs).toISOString(),
  });

  const jobId = `job_render_remake_${newVerId}_${nowMs}`;
  params.db.enqueueJob({
    id: jobId,
    lane: 'render',
    payload: {
      clipVersionId: newVerId,
      clipId: ctx.clip_id,
      bountyId: ctx.bounty_id,
      sourceAssetId: ctx.source_asset_id,
    },
    nowMs,
  });

  params.worker.emitEvent('state.changed', {
    reason: 'clip_version.remake_queued',
    clipId: ctx.clip_id,
    clipVersionId: newVerId,
    jobId,
  });

  return { clipVersionId: newVerId, versionNumber: verNum, jobId };
}

export function rejectClip(params: {
  db: AutoClipDb;
  worker: WorkerRunner;
  clipId: string;
}): { rejectedVersionsCount: number } {
  const existing = params.db.db
    .prepare(`SELECT id FROM clips WHERE id = ?`)
    .get(params.clipId);
  if (!existing) throw new Error(`Clip not found: ${params.clipId}`);

  params.db.db.prepare(`UPDATE clips SET status = 'rejected' WHERE id = ?`).run(params.clipId);
  const upd = params.db.db
    .prepare(
      `UPDATE clip_versions SET status = 'rejected'
       WHERE clip_id = ? AND status IN ('pending_approval', 'rendering')`,
    )
    .run(params.clipId);

  params.worker.emitEvent('state.changed', {
    reason: 'clip.rejected',
    clipId: params.clipId,
  });
  return { rejectedVersionsCount: Number(upd.changes) };
}
