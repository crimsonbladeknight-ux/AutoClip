export type JobLane =
  | 'submit_cr'
  | 'upload'
  | 'render'
  | 'download'
  | 'transcribe'
  | 'llm_select'
  | 'poll_stats'
  | 'sync_cr';

export type ErrorKind = 'transient' | 'quota_exhausted' | 'permanent';

export type QuotaBucket =
  | 'yt_videos_insert'
  | 'yt_batch_stats'
  | 'yt_shared_data'
  | 'yt_comment_sync';

export const LANE_CONCURRENCY_LIMITS: Record<JobLane, number> = {
  submit_cr: 3,
  upload: 2,
  render: 1,
  download: 2,
  transcribe: 1,
  llm_select: 2,
  poll_stats: 1,
  sync_cr: 1,
};

export const LANE_PRIORITY: Record<JobLane, number> = {
  submit_cr: 100,
  upload: 80,
  render: 60,
  llm_select: 50,
  transcribe: 40,
  download: 30,
  poll_stats: 20,
  sync_cr: 10,
};

export const DAILY_QUOTA_CAPS: Record<QuotaBucket, number> = {
  yt_videos_insert: 95,
  yt_batch_stats: 9_000,
  yt_shared_data: 9_000,
  yt_comment_sync: 1_000,
};

export const MIN_FREE_DISK_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB

export interface QueuedJob {
  id: string;
  lane: JobLane;
  channelId?: string | null;
  createdAtMs: number;
  availableAtMs: number;
}

export interface RunningJob {
  id: string;
  lane: JobLane;
  channelId?: string | null;
}

/**
 * Returns `YYYY-MM-DD` in `America/Los_Angeles` (Pacific Time) for YouTube quota resets.
 */
export function getPacificDateKey(nowMs: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function canConsumeQuota(
  usage: Partial<Record<QuotaBucket, number>>,
  bucket: QuotaBucket,
  cost = 1,
): boolean {
  const used = usage[bucket] ?? 0;
  if (used + cost > DAILY_QUOTA_CAPS[bucket]) return false;
  if (bucket === 'yt_comment_sync') {
    const sharedUsed = usage.yt_shared_data ?? 0;
    if (sharedUsed + cost > DAILY_QUOTA_CAPS.yt_shared_data) return false;
  }
  return true;
}

export function consumeQuota(
  usage: Partial<Record<QuotaBucket, number>>,
  bucket: QuotaBucket,
  cost = 1,
): { ok: boolean; usage: Partial<Record<QuotaBucket, number>> } {
  if (!canConsumeQuota(usage, bucket, cost)) {
    return { ok: false, usage };
  }
  const next: Partial<Record<QuotaBucket, number>> = {
    ...usage,
    [bucket]: (usage[bucket] ?? 0) + cost,
  };
  if (bucket === 'yt_comment_sync') {
    next.yt_shared_data = (usage.yt_shared_data ?? 0) + cost;
  }
  return { ok: true, usage: next };
}

export interface RetryDecision {
  action: 'retry' | 'park_until_pt_midnight' | 'manual_handoff' | 'dead_letter';
  delayMs: number | null;
}

const CR_BACKOFF_MS = [5_000, 15_000, 30_000, 60_000, 120_000, 180_000];
const UPLOAD_BACKOFF_MS = [30_000, 120_000, 300_000];
const DEFAULT_BACKOFF_MS = [10_000, 30_000, 120_000];

export function computeRetryDecision(params: {
  lane: JobLane;
  attempt: number;
  errorKind: ErrorKind;
  minutesSincePublish?: number;
}): RetryDecision {
  const { lane, attempt, errorKind, minutesSincePublish } = params;

  if (lane === 'submit_cr' && minutesSincePublish !== undefined && minutesSincePublish > 30) {
    return { action: 'manual_handoff', delayMs: null };
  }
  if (errorKind === 'quota_exhausted') {
    return { action: 'park_until_pt_midnight', delayMs: null };
  }
  if (errorKind === 'permanent') {
    return { action: lane === 'submit_cr' ? 'manual_handoff' : 'dead_letter', delayMs: null };
  }

  const schedule =
    lane === 'submit_cr' ? CR_BACKOFF_MS : lane === 'upload' ? UPLOAD_BACKOFF_MS : DEFAULT_BACKOFF_MS;
  if (attempt >= schedule.length) {
    return { action: lane === 'submit_cr' ? 'manual_handoff' : 'dead_letter', delayMs: null };
  }
  return { action: 'retry', delayMs: schedule[attempt] };
}

/**
 * Selects claimable jobs respecting per-lane concurrency, per-channel upload exclusivity,
 * priority order (`submit_cr` highest), and disk headroom for media-heavy lanes.
 */
export function selectNextClaimableJobs(params: {
  queued: QueuedJob[];
  running: RunningJob[];
  nowMs: number;
  freeDiskBytes: number;
}): QueuedJob[] {
  const { queued, running, nowMs, freeDiskBytes } = params;
  const laneCounts: Record<JobLane, number> = {
    submit_cr: 0,
    upload: 0,
    render: 0,
    download: 0,
    transcribe: 0,
    llm_select: 0,
    poll_stats: 0,
    sync_cr: 0,
  };
  const busyUploadChannels = new Set<string>();

  for (const r of running) {
    laneCounts[r.lane] += 1;
    if (r.lane === 'upload' && r.channelId) busyUploadChannels.add(r.channelId);
  }

  const sorted = [...queued]
    .filter((j) => j.availableAtMs <= nowMs)
    .sort((a, b) => LANE_PRIORITY[b.lane] - LANE_PRIORITY[a.lane] || a.createdAtMs - b.createdAtMs);

  const selected: QueuedJob[] = [];
  for (const job of sorted) {
    if ((job.lane === 'download' || job.lane === 'render') && freeDiskBytes < MIN_FREE_DISK_BYTES) {
      continue;
    }
    if (laneCounts[job.lane] >= LANE_CONCURRENCY_LIMITS[job.lane]) continue;
    if (job.lane === 'upload' && job.channelId && busyUploadChannels.has(job.channelId)) continue;

    selected.push(job);
    laneCounts[job.lane] += 1;
    if (job.lane === 'upload' && job.channelId) busyUploadChannels.add(job.channelId);
  }
  return selected;
}

export interface RetentionAsset {
  id: string;
  kind: 'raw_source_video' | 'published_version_mp4' | 'unselected_version_mp4' | 'draft_export_mp4';
  bountyActiveOrPaused?: boolean;
  settledAtMs: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function selectExpiredMediaIds(assets: RetentionAsset[], nowMs: number): string[] {
  const expired: string[] = [];
  for (const a of assets) {
    if (a.settledAtMs === null) continue;
    const ageMs = nowMs - a.settledAtMs;
    if (a.kind === 'raw_source_video') {
      if (!a.bountyActiveOrPaused && ageMs >= 7 * DAY_MS) expired.push(a.id);
    } else if (a.kind === 'published_version_mp4') {
      if (ageMs >= 30 * DAY_MS) expired.push(a.id);
    } else if (a.kind === 'unselected_version_mp4') {
      if (ageMs >= 7 * DAY_MS) expired.push(a.id);
    } else if (a.kind === 'draft_export_mp4') {
      if (ageMs >= 14 * DAY_MS) expired.push(a.id);
    }
  }
  return expired;
}
