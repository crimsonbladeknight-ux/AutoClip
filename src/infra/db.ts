import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_DDL } from './schema.ts';
import {
  computeRetryDecision,
  consumeQuota,
  getPacificDateKey,
  selectNextClaimableJobs,
  type ErrorKind,
  type JobLane,
  type QueuedJob,
  type QuotaBucket,
  type RunningJob,
} from './quota-and-jobs.ts';

export interface JobRecord {
  id: string;
  lane: JobLane;
  channelId: string | null;
  payloadJson: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'dead_letter' | 'parked';
  attempts: number;
  availableAt: string;
  leaseExpiresAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export class AutoClipDb {
  readonly db: DatabaseSync;
  readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec(SCHEMA_DDL);
    this.ensureV2Migrations();
  }

  private ensureV2Migrations(): void {
    const cols = this.db.prepare(`PRAGMA table_info(clip_versions)`).all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('cloud_storage_key')) {
      this.db.exec(`ALTER TABLE clip_versions ADD COLUMN cloud_storage_key TEXT`);
    }
    if (!names.has('cloud_storage_url')) {
      this.db.exec(`ALTER TABLE clip_versions ADD COLUMN cloud_storage_url TEXT`);
    }
  }

  close(): void {
    this.db.close();
  }

  listTables(): string[] {
    const rows = this.db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
      )
      .all() as Array<{ name: string }>;
    return rows.map((r) => r.name);
  }

  foreignKeysEnabled(): boolean {
    const row = this.db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    return row.foreign_keys === 1;
  }

  journalMode(): string {
    const row = this.db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    return String(row.journal_mode);
  }

  upsertBounty(input: {
    id: string;
    externalId?: string | null;
    name: string;
    status: 'active' | 'paused' | 'archived' | 'budget_exhausted';
    type: 'cpm' | 'per_post' | 'pool';
    isLegacy?: boolean;
    prePostReview?: boolean;
    cpmCents?: number;
    perPostCents?: number;
    minViews?: number;
    minPayoutCents?: number | null;
    maxPayoutCents?: number | null;
    creatorFeeBps?: number;
    remainingBudgetCents?: number | null;
    rulesJson: string;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO bounties (
          id, external_id, name, status, type, is_legacy, pre_post_review,
          cpm_cents, per_post_cents, min_views, min_payout_cents, max_payout_cents,
          creator_fee_bps, remaining_budget_cents, rules_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          status = excluded.status,
          type = excluded.type,
          is_legacy = excluded.is_legacy,
          pre_post_review = excluded.pre_post_review,
          cpm_cents = excluded.cpm_cents,
          per_post_cents = excluded.per_post_cents,
          min_views = excluded.min_views,
          min_payout_cents = excluded.min_payout_cents,
          max_payout_cents = excluded.max_payout_cents,
          creator_fee_bps = excluded.creator_fee_bps,
          remaining_budget_cents = excluded.remaining_budget_cents,
          rules_json = excluded.rules_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.externalId ?? null,
        input.name,
        input.status,
        input.type,
        input.isLegacy ? 1 : 0,
        input.prePostReview ? 1 : 0,
        input.cpmCents ?? 0,
        input.perPostCents ?? 0,
        input.minViews ?? 0,
        input.minPayoutCents ?? null,
        input.maxPayoutCents ?? null,
        input.creatorFeeBps ?? 1000,
        input.remainingBudgetCents ?? null,
        input.rulesJson,
        input.updatedAt,
      );
  }

  insertSourceAsset(input: {
    id: string;
    bountyId: string;
    sourceUrl?: string | null;
    localVideoPath?: string | null;
    localAudioPath?: string | null;
    transcriptPath?: string | null;
    durationSec?: number | null;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO source_assets (id, bounty_id, source_url, local_video_path, local_audio_path, transcript_path, duration_sec, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.bountyId,
        input.sourceUrl ?? null,
        input.localVideoPath ?? null,
        input.localAudioPath ?? null,
        input.transcriptPath ?? null,
        input.durationSec ?? null,
        input.createdAt,
      );
  }

  upsertChannel(input: {
    id: string;
    youtubeChannelId: string;
    name: string;
    linkedToContentRewards: boolean;
    tokenRef: string;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO channels (id, youtube_channel_id, name, linked_to_content_rewards, token_ref, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           linked_to_content_rewards = excluded.linked_to_content_rewards,
           token_ref = excluded.token_ref`,
      )
      .run(
        input.id,
        input.youtubeChannelId,
        input.name,
        input.linkedToContentRewards ? 1 : 0,
        input.tokenRef,
        input.createdAt,
      );
  }

  insertClip(input: {
    id: string;
    bountyId: string;
    sourceAssetId: string;
    startMs: number;
    endMs: number;
    transcript: string;
    status: 'active' | 'published' | 'rejected';
    dedupUnlocked?: boolean;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO clips (id, bounty_id, source_asset_id, start_ms, end_ms, transcript, status, dedup_unlocked, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.bountyId,
        input.sourceAssetId,
        input.startMs,
        input.endMs,
        input.transcript,
        input.status,
        input.dedupUnlocked ? 1 : 0,
        input.createdAt,
      );
  }

  insertClipVersion(input: {
    id: string;
    clipId: string;
    versionNumber: number;
    parentVersionId: string | null;
    kind: 'initial' | 'targeted_revision' | 'remake' | 'viewer_comment_revision';
    status:
      | 'rendering'
      | 'render_failed'
      | 'pending_approval'
      | 'approved'
      | 'uploading'
      | 'upload_failed'
      | 'published'
      | 'rejected';
    recipeJson: string;
    changeSummary: string;
    videoPath?: string | null;
    errorMessage?: string | null;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO clip_versions (id, clip_id, version_number, parent_version_id, kind, status, recipe_json, change_summary, video_path, error_message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.clipId,
        input.versionNumber,
        input.parentVersionId,
        input.kind,
        input.status,
        input.recipeJson,
        input.changeSummary,
        input.videoPath ?? null,
        input.errorMessage ?? null,
        input.createdAt,
      );
  }

  insertRevisionComment(input: {
    id: string;
    clipVersionId: string;
    source: 'operator' | 'youtube_viewer';
    timestampSec: number | null;
    text: string;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO revision_comments (id, clip_version_id, source, timestamp_sec, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.clipVersionId,
        input.source,
        input.timestampSec,
        input.text,
        input.createdAt,
      );
  }

  insertPublication(input: {
    id: string;
    bountyId: string;
    clipId: string;
    clipVersionId: string;
    channelId: string;
    status: 'uploading' | 'upload_failed' | 'published' | 'exported_for_draft';
    youtubeVideoId?: string | null;
    latestViews?: number;
    latestLikes?: number;
    latestComments?: number;
    estGrossCents?: number | null;
    estNetCents?: number | null;
    publishedAt?: string | null;
    errorMessage?: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO publications (
          id, bounty_id, clip_id, clip_version_id, channel_id, status,
          youtube_video_id, latest_views, latest_likes, latest_comments,
          est_gross_cents, est_net_cents, published_at, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.bountyId,
        input.clipId,
        input.clipVersionId,
        input.channelId,
        input.status,
        input.youtubeVideoId ?? null,
        input.latestViews ?? 0,
        input.latestLikes ?? 0,
        input.latestComments ?? 0,
        input.estGrossCents ?? null,
        input.estNetCents ?? null,
        input.publishedAt ?? null,
        input.errorMessage ?? null,
      );
  }

  enqueueJob(input: {
    id: string;
    lane: JobLane;
    channelId?: string | null;
    payload: unknown;
    nowMs: number;
    availableAtMs?: number;
  }): JobRecord {
    const nowIso = new Date(input.nowMs).toISOString();
    const availIso = new Date(input.availableAtMs ?? input.nowMs).toISOString();
    const payloadJson = JSON.stringify(input.payload);
    this.db
      .prepare(
        `INSERT INTO jobs (id, lane, channel_id, payload_json, status, attempts, available_at, lease_expires_at, last_error, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'queued', 0, ?, NULL, NULL, ?, ?)`,
      )
      .run(input.id, input.lane, input.channelId ?? null, payloadJson, availIso, nowIso, nowIso);
    return {
      id: input.id,
      lane: input.lane,
      channelId: input.channelId ?? null,
      payloadJson,
      status: 'queued',
      attempts: 0,
      availableAt: availIso,
      leaseExpiresAt: null,
      lastError: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  claimJobs(params: { nowMs: number; freeDiskBytes: number; leaseMs?: number }): JobRecord[] {
    const leaseMs = params.leaseMs ?? 15_000;
    const nowIso = new Date(params.nowMs).toISOString();
    const leaseIso = new Date(params.nowMs + leaseMs).toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const queuedRows = this.db
        .prepare(
          `SELECT id, lane, channel_id, payload_json, status, attempts, available_at, lease_expires_at, last_error, created_at, updated_at
           FROM jobs WHERE status = 'queued'`,
        )
        .all() as Array<Record<string, unknown>>;

      const runningRows = this.db
        .prepare(`SELECT id, lane, channel_id FROM jobs WHERE status = 'running'`)
        .all() as Array<{ id: string; lane: JobLane; channel_id: string | null }>;

      const queued: QueuedJob[] = queuedRows.map((r) => ({
        id: String(r.id),
        lane: r.lane as JobLane,
        channelId: (r.channel_id as string | null) ?? null,
        createdAtMs: Date.parse(String(r.created_at)),
        availableAtMs: Date.parse(String(r.available_at)),
      }));

      const running: RunningJob[] = runningRows.map((r) => ({
        id: r.id,
        lane: r.lane,
        channelId: r.channel_id,
      }));

      const toClaim = selectNextClaimableJobs({
        queued,
        running,
        nowMs: params.nowMs,
        freeDiskBytes: params.freeDiskBytes,
      });

      const updateStmt = this.db.prepare(
        `UPDATE jobs SET status = 'running', attempts = attempts + 1, lease_expires_at = ?, updated_at = ? WHERE id = ?`,
      );

      const claimed: JobRecord[] = [];
      for (const item of toClaim) {
        updateStmt.run(leaseIso, nowIso, item.id);
        const row = queuedRows.find((r) => String(r.id) === item.id)!;
        claimed.push({
          id: item.id,
          lane: item.lane,
          channelId: item.channelId ?? null,
          payloadJson: String(row.payload_json),
          status: 'running',
          attempts: Number(row.attempts) + 1,
          availableAt: String(row.available_at),
          leaseExpiresAt: leaseIso,
          lastError: (row.last_error as string | null) ?? null,
          createdAt: String(row.created_at),
          updatedAt: nowIso,
        });
      }

      this.db.exec('COMMIT');
      return claimed;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  renewJobLease(jobId: string, nowMs: number, leaseMs = 15_000): boolean {
    const res = this.db
      .prepare(
        `UPDATE jobs SET lease_expires_at = ?, updated_at = ? WHERE id = ? AND status = 'running'`,
      )
      .run(new Date(nowMs + leaseMs).toISOString(), new Date(nowMs).toISOString(), jobId);
    return Number(res.changes) > 0;
  }

  recoverStaleLeases(nowMs: number): number {
    const nowIso = new Date(nowMs).toISOString();
    const res = this.db
      .prepare(
        `UPDATE jobs SET status = 'queued', lease_expires_at = NULL, updated_at = ?
         WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?`,
      )
      .run(nowIso, nowIso);
    return Number(res.changes);
  }

  completeJob(jobId: string, nowMs: number): void {
    const nowIso = new Date(nowMs).toISOString();
    this.db
      .prepare(
        `UPDATE jobs SET status = 'completed', lease_expires_at = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(nowIso, jobId);
  }

  failJob(params: {
    jobId: string;
    lane: JobLane;
    attempt: number;
    errorKind: ErrorKind;
    errorMessage: string;
    nowMs: number;
    minutesSincePublish?: number;
  }): { status: JobRecord['status']; delayMs: number | null } {
    const decision = computeRetryDecision({
      lane: params.lane,
      attempt: params.attempt,
      errorKind: params.errorKind,
      minutesSincePublish: params.minutesSincePublish,
    });
    const nowIso = new Date(params.nowMs).toISOString();

    if (decision.action === 'retry' && decision.delayMs !== null) {
      const nextAvail = new Date(params.nowMs + decision.delayMs).toISOString();
      this.db
        .prepare(
          `UPDATE jobs SET status = 'queued', available_at = ?, lease_expires_at = NULL, last_error = ?, updated_at = ? WHERE id = ?`,
        )
        .run(nextAvail, params.errorMessage, nowIso, params.jobId);
      return { status: 'queued', delayMs: decision.delayMs };
    }

    const terminalStatus: JobRecord['status'] =
      decision.action === 'park_until_pt_midnight' ? 'parked' : 'dead_letter';
    this.db
      .prepare(
        `UPDATE jobs SET status = ?, lease_expires_at = NULL, last_error = ?, updated_at = ? WHERE id = ?`,
      )
      .run(terminalStatus, params.errorMessage, nowIso, params.jobId);
    return { status: terminalStatus, delayMs: null };
  }

  getQuotaUsage(nowMs: number): Partial<Record<QuotaBucket, number>> {
    const ptDate = getPacificDateKey(nowMs);
    const rows = this.db
      .prepare(`SELECT bucket, units_used FROM api_quota_ledger WHERE pt_date = ?`)
      .all(ptDate) as Array<{ bucket: QuotaBucket; units_used: number }>;
    const usage: Partial<Record<QuotaBucket, number>> = {};
    for (const r of rows) usage[r.bucket] = r.units_used;
    return usage;
  }

  tryConsumeQuota(bucket: QuotaBucket, nowMs: number, cost = 1): boolean {
    const ptDate = getPacificDateKey(nowMs);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const current = this.getQuotaUsage(nowMs);
      const res = consumeQuota(current, bucket, cost);
      if (!res.ok) {
        this.db.exec('ROLLBACK');
        return false;
      }
      const upsert = this.db.prepare(
        `INSERT INTO api_quota_ledger (bucket, pt_date, units_used) VALUES (?, ?, ?)
         ON CONFLICT(bucket, pt_date) DO UPDATE SET units_used = excluded.units_used`,
      );
      for (const [b, units] of Object.entries(res.usage)) {
        upsert.run(b, ptDate, units);
      }
      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  listJobs(): JobRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, lane, channel_id, payload_json, status, attempts, available_at, lease_expires_at, last_error, created_at, updated_at
         FROM jobs ORDER BY created_at DESC LIMIT 100`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      lane: r.lane as JobLane,
      channelId: (r.channel_id as string | null) ?? null,
      payloadJson: String(r.payload_json),
      status: r.status as JobRecord['status'],
      attempts: Number(r.attempts),
      availableAt: String(r.available_at),
      leaseExpiresAt: (r.lease_expires_at as string | null) ?? null,
      lastError: (r.last_error as string | null) ?? null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  getDashboardSnapshot(nowMs: number) {
    const bounties = this.db.prepare(`SELECT * FROM bounties ORDER BY updated_at DESC`).all();
    const sourceAssets = this.db.prepare(`SELECT * FROM source_assets ORDER BY created_at DESC`).all();
    const channels = this.db.prepare(`SELECT * FROM channels ORDER BY created_at ASC`).all();
    const clips = this.db.prepare(`SELECT * FROM clips ORDER BY created_at DESC`).all();
    const clipVersions = this.db.prepare(`SELECT * FROM clip_versions ORDER BY version_number ASC`).all();
    const revisionComments = this.db.prepare(`SELECT * FROM revision_comments ORDER BY created_at ASC`).all();
    const publications = this.db.prepare(`SELECT * FROM publications ORDER BY published_at DESC`).all();
    const submissions = this.db.prepare(`SELECT * FROM submissions ORDER BY updated_at DESC`).all();
    const payouts = this.db.prepare(`SELECT * FROM payouts ORDER BY settled_at DESC`).all();
    const jobs = this.listJobs();
    const quota = this.getQuotaUsage(nowMs);
    return {
      bounties,
      sourceAssets,
      channels,
      clips,
      clipVersions,
      revisionComments,
      publications,
      submissions,
      payouts,
      jobs,
      quota,
    };
  }
}
