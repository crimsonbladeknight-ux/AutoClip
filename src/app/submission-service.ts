import crypto from 'node:crypto';
import type { AutoClipDb } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import { computeRetryDecision, type ErrorKind } from '../infra/quota-and-jobs.ts';

export const CR_SUBMISSION_WINDOW_MIN = 30;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export interface SubmissionEligibilityResult {
  eligible: boolean;
  reason: 'ok' | 'not_found' | 'draft_export_not_submittable' | 'legacy_bounty_not_submittable' | 'missing_external_bounty_id';
  message: string;
}

interface PubJoinRow {
  publication_id: string;
  bounty_id: string;
  external_bounty_id: string | null;
  bounty_is_legacy: number;
  pub_status: string;
  youtube_video_id: string | null;
  published_at: string | null;
}

interface SubRow {
  id: string;
  publication_id: string;
  status: string;
  external_submission_id: string | null;
  idempotency_key: string | null;
  attempts: number;
  flagged: number;
  review_comment: string | null;
  tracking_window_ends_at: string | null;
}

export function youtubeShortsUrl(youtubeVideoId: string): string {
  return `https://youtube.com/shorts/${youtubeVideoId}`;
}

export function checkSubmissionEligibility(
  db: AutoClipDb,
  publicationId: string,
): SubmissionEligibilityResult {
  const row = db.db
    .prepare(
      `SELECT p.id AS publication_id, p.bounty_id, b.external_id AS external_bounty_id,
              b.is_legacy AS bounty_is_legacy, p.status AS pub_status,
              p.youtube_video_id, p.published_at
       FROM publications p
       JOIN bounties b ON b.id = p.bounty_id
       WHERE p.id = ?`,
    )
    .get(publicationId) as PubJoinRow | undefined;

  if (!row) {
    return { eligible: false, reason: 'not_found', message: `Publication '${publicationId}' not found.` };
  }
  if (!row.youtube_video_id || row.pub_status === 'exported_for_draft') {
    return {
      eligible: false,
      reason: 'draft_export_not_submittable',
      message: 'Pre-post Review MP4 drafts (without a YouTube video ID) cannot be submitted via Content Rewards MCP.',
    };
  }
  if (row.bounty_is_legacy === 1) {
    return {
      eligible: false,
      reason: 'legacy_bounty_not_submittable',
      message: 'Legacy Whop Bounties are not supported by Content Rewards MCP — submit manually on Whop.',
    };
  }
  if (!row.external_bounty_id) {
    return {
      eligible: false,
      reason: 'missing_external_bounty_id',
      message: `Bounty '${row.bounty_id}' is missing an external Content Rewards campaign ID.`,
    };
  }
  return { eligible: true, reason: 'ok', message: 'Eligible for Content Rewards MCP submission.' };
}

/**
 * Ensures a `submissions` row exists with a durable, unique `idempotency_key`
 * and enqueues a highest-priority `submit_cr` worker job immediately.
 */
export function enqueueSubmissionForPublication(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
  publicationId: string;
}):
  | { ok: false; reason: SubmissionEligibilityResult['reason']; message: string }
  | { ok: true; submissionId: string; idempotencyKey: string; jobId: string } {
  const { db, adapters, publicationId } = params;
  const check = checkSubmissionEligibility(db, publicationId);
  if (!check.eligible) {
    return { ok: false, reason: check.reason, message: check.message };
  }

  const nowMs = adapters.clock.nowMs();
  const nowIso = new Date(nowMs).toISOString();

  let existing = db.db
    .prepare(`SELECT id, idempotency_key FROM submissions WHERE publication_id = ?`)
    .get(publicationId) as { id: string; idempotency_key: string | null } | undefined;

  let submissionId: string;
  let idempotencyKey: string;

  if (existing) {
    submissionId = existing.id;
    idempotencyKey = existing.idempotency_key ?? `idem_${publicationId}_${crypto.randomUUID()}`;
    if (!existing.idempotency_key) {
      db.db
        .prepare(`UPDATE submissions SET idempotency_key = ?, updated_at = ? WHERE id = ?`)
        .run(idempotencyKey, nowIso, submissionId);
    }
  } else {
    submissionId = `sub_${publicationId}`;
    idempotencyKey = `idem_${publicationId}_${crypto.randomUUID()}`;
    db.db
      .prepare(
        `INSERT INTO submissions (id, publication_id, status, idempotency_key, attempts, flagged, updated_at)
         VALUES (?, ?, 'not_submitted', ?, 0, 0, ?)`,
      )
      .run(submissionId, publicationId, idempotencyKey, nowIso);
  }

  const jobId = `job_submit_cr_${publicationId}_${nowMs}`;
  db.enqueueJob({
    id: jobId,
    lane: 'submit_cr',
    payload: { publicationId, submissionId },
    nowMs,
  });

  return { ok: true, submissionId, idempotencyKey, jobId };
}

export type ExecuteSubmissionResult =
  | { ok: true; externalSubmissionId: string; idempotencyKey: string }
  | {
      ok: false;
      action: 'retry' | 'manual_handoff';
      delayMs: number | null;
      errorKind: ErrorKind;
      message: string;
      manualUrl?: string;
    };

export async function executeSubmissionJob(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
  publicationId: string;
}): Promise<ExecuteSubmissionResult> {
  const { db, adapters, publicationId } = params;
  const check = checkSubmissionEligibility(db, publicationId);
  if (!check.eligible) {
    return {
      ok: false,
      action: 'manual_handoff',
      delayMs: null,
      errorKind: 'permanent',
      message: check.message,
    };
  }

  const pub = db.db
    .prepare(
      `SELECT p.id AS publication_id, p.bounty_id, b.external_id AS external_bounty_id,
              b.is_legacy AS bounty_is_legacy, p.status AS pub_status,
              p.youtube_video_id, p.published_at
       FROM publications p
       JOIN bounties b ON b.id = p.bounty_id
       WHERE p.id = ?`,
    )
    .get(publicationId) as PubJoinRow;

  const nowMs = adapters.clock.nowMs();
  const nowIso = new Date(nowMs).toISOString();

  let sub = db.db
    .prepare(`SELECT * FROM submissions WHERE publication_id = ?`)
    .get(publicationId) as SubRow | undefined;

  if (!sub) {
    const id = `sub_${publicationId}`;
    const key = `idem_${publicationId}_${crypto.randomUUID()}`;
    db.db
      .prepare(
        `INSERT INTO submissions (id, publication_id, status, idempotency_key, attempts, flagged, updated_at)
         VALUES (?, ?, 'not_submitted', ?, 0, 0, ?)`,
      )
      .run(id, publicationId, key, nowIso);
    sub = db.db.prepare(`SELECT * FROM submissions WHERE id = ?`).get(id) as SubRow;
  }

  const idempotencyKey = sub.idempotency_key ?? `idem_${publicationId}_${crypto.randomUUID()}`;
  const publishedAtMs = pub.published_at ? Date.parse(pub.published_at) : nowMs;
  const minutesSincePublish = Math.max(0, (nowMs - publishedAtMs) / 60_000);
  const videoUrl = youtubeShortsUrl(pub.youtube_video_id!);

  // Hard 30-minute Content Rewards window escalation
  if (minutesSincePublish > CR_SUBMISSION_WINDOW_MIN) {
    const msg = `30-minute Content Rewards submission window elapsed (${Math.round(minutesSincePublish)}m since publish) — manual handoff required.`;
    db.db
      .prepare(
        `UPDATE submissions SET status = 'manual_handoff_required', review_comment = ?, updated_at = ? WHERE id = ?`,
      )
      .run(msg, nowIso, sub.id);
    return {
      ok: false,
      action: 'manual_handoff',
      delayMs: null,
      errorKind: 'permanent',
      message: msg,
      manualUrl: videoUrl,
    };
  }

  const attemptIndex = sub.attempts; // 0-based before this attempt
  db.db
    .prepare(`UPDATE submissions SET attempts = attempts + 1, idempotency_key = ?, updated_at = ? WHERE id = ?`)
    .run(idempotencyKey, nowIso, sub.id);

  try {
    const res = await adapters.bountySource.createSubmission({
      externalBountyId: pub.external_bounty_id!,
      videoUrl,
      idempotencyKey,
    });

    const trackingEndsIso = new Date(publishedAtMs + THIRTY_DAYS_MS).toISOString();
    db.db
      .prepare(
        `UPDATE submissions
         SET status = 'pending', external_submission_id = ?, tracking_window_ends_at = ?, review_comment = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(res.externalSubmissionId, trackingEndsIso, nowIso, sub.id);

    return { ok: true, externalSubmissionId: res.externalSubmissionId, idempotencyKey };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const lower = message.toLowerCase();
    const errorKind: ErrorKind =
      lower.includes('400') || lower.includes('401') || lower.includes('403') || lower.includes('invalid')
        ? 'permanent'
        : 'transient';

    const decision = computeRetryDecision({
      lane: 'submit_cr',
      attempt: attemptIndex,
      errorKind,
      minutesSincePublish,
    });

    if (decision.action === 'retry') {
      db.db
        .prepare(`UPDATE submissions SET status = 'submission_failed', review_comment = ?, updated_at = ? WHERE id = ?`)
        .run(message, nowIso, sub.id);
      return {
        ok: false,
        action: 'retry',
        delayMs: decision.delayMs,
        errorKind,
        message,
        manualUrl: videoUrl,
      };
    }

    db.db
      .prepare(`UPDATE submissions SET status = 'manual_handoff_required', review_comment = ?, updated_at = ? WHERE id = ?`)
      .run(message, nowIso, sub.id);
    return {
      ok: false,
      action: 'manual_handoff',
      delayMs: null,
      errorKind,
      message,
      manualUrl: videoUrl,
    };
  }
}

export async function syncSubmissionsFromContentRewards(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
}): Promise<{ synced: number; updated: number }> {
  const { db, adapters } = params;
  const nowIso = new Date(adapters.clock.nowMs()).toISOString();
  const remote = await adapters.bountySource.listSubmissions();
  let updated = 0;

  const updateStmt = db.db.prepare(
    `UPDATE submissions
     SET status = ?, flagged = ?, review_comment = ?, updated_at = ?
     WHERE external_submission_id = ?`,
  );

  for (const item of remote) {
    const normalizedStatus =
      item.status === 'approved' || item.status === 'rejected' || item.status === 'pending'
        ? item.status
        : 'pending';
    const res = updateStmt.run(
      normalizedStatus,
      item.flagged ? 1 : 0,
      item.reviewComment,
      nowIso,
      item.externalSubmissionId,
    );
    if (Number(res.changes) > 0) updated += 1;
  }

  return { synced: remote.length, updated };
}

export function listManualHandoffAlerts(db: AutoClipDb): Array<{
  submissionId: string;
  publicationId: string;
  youtubeVideoId: string | null;
  manualUrl: string | null;
  reviewComment: string | null;
  updatedAt: string;
}> {
  const rows = db.db
    .prepare(
      `SELECT s.id AS submission_id, s.publication_id, p.youtube_video_id, s.review_comment, s.updated_at
       FROM submissions s
       JOIN publications p ON p.id = s.publication_id
       WHERE s.status = 'manual_handoff_required'
       ORDER BY s.updated_at DESC`,
    )
    .all() as Array<{
    submission_id: string;
    publication_id: string;
    youtube_video_id: string | null;
    review_comment: string | null;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    submissionId: r.submission_id,
    publicationId: r.publication_id,
    youtubeVideoId: r.youtube_video_id,
    manualUrl: r.youtube_video_id ? youtubeShortsUrl(r.youtube_video_id) : null,
    reviewComment: r.review_comment,
    updatedAt: r.updated_at,
  }));
}
