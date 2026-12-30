export type EarningsBountyType = 'cpm' | 'per_post' | 'pool';

export interface BountyEarningsConfig {
  id: string;
  type: EarningsBountyType;
  /** Cents per 1,000 views for `cpm` bounties. */
  cpmCents?: number;
  /** Flat payout in cents for `per_post` bounties. */
  perPostCents?: number;
  /** Minimum views required before any payout accrues. */
  minViews?: number;
  /** Minimum gross payout in cents required before payout accrues (CPM). */
  minPayoutCents?: number;
  /** Maximum gross payout in cents per Publication. */
  maxPayoutCents?: number;
  /** Creator platform fee in basis points (1000 = 10%). Defaults: 1000 for cpm/pool, 0 for per_post. */
  creatorFeeBps?: number;
  /** Optional operator-entered remaining campaign budget cap in cents. */
  remainingBudgetCents?: number | null;
}

export interface PublicationEarningsInput {
  publicationId: string;
  views: number;
  submissionStatus: 'not_submitted' | 'pending' | 'approved' | 'rejected' | 'submission_failed' | 'manual_handoff_required';
  submissionFlagged: boolean;
}

export type EarningsReason =
  | 'ok'
  | 'submission_rejected'
  | 'bot_score_flagged'
  | 'below_min_views'
  | 'below_min_payout'
  | 'capped_at_max_payout'
  | 'pool_share_unknown';

export interface PublicationEarningsResult {
  publicationId: string;
  views: number;
  estGrossCents: number | null;
  creatorFeeCents: number | null;
  estNetCents: number | null;
  reason: EarningsReason;
}

export interface BountyEarningsRollup {
  bountyId: string;
  totalViews: number;
  estGrossCents: number | null;
  estNetCents: number | null;
  settledPayoutCents: number;
  budgetCapApplied: boolean;
  publications: PublicationEarningsResult[];
}

export function defaultCreatorFeeBps(type: EarningsBountyType): number {
  return type === 'per_post' ? 0 : 1000;
}

export function calculatePublicationEarnings(
  config: BountyEarningsConfig,
  pub: PublicationEarningsInput,
): PublicationEarningsResult {
  const views = Math.max(0, Math.floor(pub.views));

  if (pub.submissionStatus === 'rejected') {
    return { publicationId: pub.publicationId, views, estGrossCents: 0, creatorFeeCents: 0, estNetCents: 0, reason: 'submission_rejected' };
  }
  if (pub.submissionFlagged) {
    return { publicationId: pub.publicationId, views, estGrossCents: 0, creatorFeeCents: 0, estNetCents: 0, reason: 'bot_score_flagged' };
  }
  if (config.type === 'pool') {
    return { publicationId: pub.publicationId, views, estGrossCents: null, creatorFeeCents: null, estNetCents: null, reason: 'pool_share_unknown' };
  }

  const minViews = config.minViews ?? 0;
  if (views < minViews) {
    return { publicationId: pub.publicationId, views, estGrossCents: 0, creatorFeeCents: 0, estNetCents: 0, reason: 'below_min_views' };
  }

  let gross = 0;
  let reason: EarningsReason = 'ok';

  if (config.type === 'per_post') {
    gross = Math.max(0, Math.floor(config.perPostCents ?? 0));
  } else {
    const cpm = Math.max(0, Math.floor(config.cpmCents ?? 0));
    gross = Math.floor((views * cpm) / 1000);
    if (config.minPayoutCents !== undefined && gross < config.minPayoutCents) {
      return { publicationId: pub.publicationId, views, estGrossCents: 0, creatorFeeCents: 0, estNetCents: 0, reason: 'below_min_payout' };
    }
    if (config.maxPayoutCents !== undefined && gross > config.maxPayoutCents) {
      gross = config.maxPayoutCents;
      reason = 'capped_at_max_payout';
    }
  }

  const feeBps = config.creatorFeeBps ?? defaultCreatorFeeBps(config.type);
  const fee = Math.round((gross * feeBps) / 10_000);
  return {
    publicationId: pub.publicationId,
    views,
    estGrossCents: gross,
    creatorFeeCents: fee,
    estNetCents: gross - fee,
    reason,
  };
}

export function rollupBountyEarnings(
  config: BountyEarningsConfig,
  publications: PublicationEarningsInput[],
  settledPayoutCents = 0,
): BountyEarningsRollup {
  const results = publications.map((p) => calculatePublicationEarnings(config, p));
  const totalViews = results.reduce((sum, r) => sum + r.views, 0);

  if (config.type === 'pool') {
    return {
      bountyId: config.id,
      totalViews,
      estGrossCents: null,
      estNetCents: null,
      settledPayoutCents,
      budgetCapApplied: false,
      publications: results,
    };
  }

  let grossSum = results.reduce((sum, r) => sum + (r.estGrossCents ?? 0), 0);
  let netSum = results.reduce((sum, r) => sum + (r.estNetCents ?? 0), 0);
  let budgetCapApplied = false;

  if (config.remainingBudgetCents !== undefined && config.remainingBudgetCents !== null && grossSum > config.remainingBudgetCents) {
    const cap = Math.max(0, Math.floor(config.remainingBudgetCents));
    const feeBps = config.creatorFeeBps ?? defaultCreatorFeeBps(config.type);
    const capFee = Math.round((cap * feeBps) / 10_000);
    grossSum = cap;
    netSum = cap - capFee;
    budgetCapApplied = true;
  }

  return {
    bountyId: config.id,
    totalViews,
    estGrossCents: grossSum,
    estNetCents: netSum,
    settledPayoutCents,
    budgetCapApplied,
    publications: results,
  };
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * Tiered `videos.batchGetStats` polling cadence (Ticket 09 §1):
 * - 0..48h: every 15 min
 * - 48h..7d: every 1 hour
 * - 7d..30d: every 6 hours
 * - >30d: every 24 hours (null if Bounty is archived)
 */
export function nextStatsPollIntervalMs(ageMs: number, bountyArchived = false): number | null {
  if (ageMs < 0) return 15 * MINUTE_MS;
  if (ageMs < 48 * HOUR_MS) return 15 * MINUTE_MS;
  if (ageMs < 7 * DAY_MS) return 1 * HOUR_MS;
  if (ageMs <= 30 * DAY_MS) return 6 * HOUR_MS;
  return bountyArchived ? null : 24 * HOUR_MS;
}

/** Splits YouTube video IDs into `videos.batchGetStats` batches (max 50/call). */
export function chunkVideoIds(videoIds: string[], batchSize = 50): string[][] {
  const unique = Array.from(new Set(videoIds.filter(Boolean)));
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += batchSize) {
    chunks.push(unique.slice(i, i + batchSize));
  }
  return chunks;
}

/** Delta deduplication for `publication_metric_snapshots` (Ticket 09 §3). */
export function shouldRecordMetricSnapshot(
  prev: { views: number; polledAtMs: number } | null,
  next: { views: number; polledAtMs: number },
): boolean {
  if (!prev) return true;
  if (next.views !== prev.views) return true;
  return next.polledAtMs - prev.polledAtMs >= DAY_MS;
}
