import type { AutoClipDb } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import {
  calculatePublicationEarnings,
  chunkVideoIds,
  nextStatsPollIntervalMs,
  rollupBountyEarnings,
  shouldRecordMetricSnapshot,
  type BountyEarningsConfig,
  type BountyEarningsRollup,
  type EarningsBountyType,
  type PublicationEarningsInput,
} from '../domain/earnings-and-tracking.ts';

interface PollablePubRow {
  publication_id: string;
  bounty_id: string;
  youtube_video_id: string;
  published_at: string | null;
  last_stats_polled_at: string | null;
  bounty_status: string;
  bounty_type: EarningsBountyType;
  cpm_cents: number;
  per_post_cents: number;
  min_views: number;
  min_payout_cents: number | null;
  max_payout_cents: number | null;
  creator_fee_bps: number;
  remaining_budget_cents: number | null;
  submission_status: PublicationEarningsInput['submissionStatus'] | null;
  submission_flagged: number | null;
}

export interface PollStatsResult {
  dueCount: number;
  batchesAttempted: number;
  updatedPublications: number;
  snapshotsRecorded: number;
  quotaExhausted: boolean;
}

function rowToBountyConfig(r: {
  bounty_id: string;
  bounty_type: EarningsBountyType;
  cpm_cents: number;
  per_post_cents: number;
  min_views: number;
  min_payout_cents: number | null;
  max_payout_cents: number | null;
  creator_fee_bps: number;
  remaining_budget_cents: number | null;
}): BountyEarningsConfig {
  return {
    id: r.bounty_id,
    type: r.bounty_type,
    cpmCents: r.cpm_cents,
    perPostCents: r.per_post_cents,
    minViews: r.min_views,
    minPayoutCents: r.min_payout_cents ?? undefined,
    maxPayoutCents: r.max_payout_cents ?? undefined,
    creatorFeeBps: r.creator_fee_bps,
    remainingBudgetCents: r.remaining_budget_cents,
  };
}

export async function pollDuePublicationStats(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
  forceAll?: boolean;
}): Promise<PollStatsResult> {
  const { db, adapters, forceAll = false } = params;
  const nowMs = adapters.clock.nowMs();
  const nowIso = new Date(nowMs).toISOString();

  const rows = db.db
    .prepare(
      `SELECT p.id AS publication_id, p.bounty_id, p.youtube_video_id, p.published_at, p.last_stats_polled_at,
              b.status AS bounty_status, b.type AS bounty_type, b.cpm_cents, b.per_post_cents,
              b.min_views, b.min_payout_cents, b.max_payout_cents, b.creator_fee_bps, b.remaining_budget_cents,
              s.status AS submission_status, s.flagged AS submission_flagged
       FROM publications p
       JOIN bounties b ON b.id = p.bounty_id
       LEFT JOIN submissions s ON s.publication_id = p.id
       WHERE p.status = 'published' AND p.youtube_video_id IS NOT NULL`,
    )
    .all() as PollablePubRow[];

  const dueRows = rows.filter((r) => {
    if (forceAll) return true;
    const publishedAtMs = r.published_at ? Date.parse(r.published_at) : nowMs;
    const intervalMs = nextStatsPollIntervalMs(nowMs - publishedAtMs, r.bounty_status === 'archived');
    if (intervalMs === null) return false;
    if (!r.last_stats_polled_at) return true;
    return nowMs - Date.parse(r.last_stats_polled_at) >= intervalMs;
  });

  if (dueRows.length === 0) {
    return {
      dueCount: 0,
      batchesAttempted: 0,
      updatedPublications: 0,
      snapshotsRecorded: 0,
      quotaExhausted: false,
    };
  }

  const byVideoId = new Map<string, PollablePubRow>();
  for (const r of dueRows) {
    byVideoId.set(r.youtube_video_id, r);
  }

  const batches = chunkVideoIds(Array.from(byVideoId.keys()), 50);
  let batchesAttempted = 0;
  let updatedPublications = 0;
  let snapshotsRecorded = 0;
  let quotaExhausted = false;

  const updatePubStmt = db.db.prepare(
    `UPDATE publications
     SET latest_views = ?, latest_likes = ?, latest_comments = ?,
         est_gross_cents = ?, est_net_cents = ?, last_stats_polled_at = ?
     WHERE id = ?`,
  );
  const lastSnapStmt = db.db.prepare(
    `SELECT views, polled_at FROM publication_metric_snapshots
     WHERE publication_id = ? ORDER BY id DESC LIMIT 1`,
  );
  const insertSnapStmt = db.db.prepare(
    `INSERT INTO publication_metric_snapshots (publication_id, polled_at, views, likes, comments, est_net_cents)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );

  for (const batch of batches) {
    if (!db.tryConsumeQuota('yt_batch_stats', nowMs, 1)) {
      quotaExhausted = true;
      break;
    }
    batchesAttempted += 1;
    const statsList = await adapters.youtubeStats.batchGetStats(batch);

    for (const stat of statsList) {
      const row = byVideoId.get(stat.youtubeVideoId);
      if (!row) continue;

      const earnings = calculatePublicationEarnings(rowToBountyConfig(row), {
        publicationId: row.publication_id,
        views: stat.views,
        submissionStatus: row.submission_status ?? 'not_submitted',
        submissionFlagged: row.submission_flagged === 1,
      });

      updatePubStmt.run(
        stat.views,
        stat.likes,
        stat.comments,
        earnings.estGrossCents,
        earnings.estNetCents,
        nowIso,
        row.publication_id,
      );
      updatedPublications += 1;

      const prevSnap = lastSnapStmt.get(row.publication_id) as
        | { views: number; polled_at: string }
        | undefined;
      const shouldRecord = shouldRecordMetricSnapshot(
        prevSnap ? { views: prevSnap.views, polledAtMs: Date.parse(prevSnap.polled_at) } : null,
        { views: stat.views, polledAtMs: nowMs },
      );
      if (shouldRecord) {
        insertSnapStmt.run(
          row.publication_id,
          nowIso,
          stat.views,
          stat.likes,
          stat.comments,
          earnings.estNetCents,
        );
        snapshotsRecorded += 1;
      }
    }
  }

  return {
    dueCount: dueRows.length,
    batchesAttempted,
    updatedPublications,
    snapshotsRecorded,
    quotaExhausted,
  };
}

export async function syncPayoutsFromContentRewards(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
}): Promise<{ synced: number; upserted: number }> {
  const { db, adapters } = params;
  const remotePayouts = await adapters.bountySource.listPayouts();
  let upserted = 0;

  const findBountyByExternal = db.db.prepare(`SELECT id FROM bounties WHERE external_id = ?`);
  const upsertStmt = db.db.prepare(
    `INSERT INTO payouts (id, bounty_id, external_payout_id, amount_cents, status, settled_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(external_payout_id) DO UPDATE SET
       bounty_id = excluded.bounty_id,
       amount_cents = excluded.amount_cents,
       status = excluded.status,
       settled_at = excluded.settled_at`,
  );

  for (const p of remotePayouts) {
    let localBountyId: string | null = null;
    if (p.externalBountyId) {
      const bRow = findBountyByExternal.get(p.externalBountyId) as { id: string } | undefined;
      localBountyId = bRow?.id ?? null;
    }
    upsertStmt.run(
      `pay_${p.externalPayoutId}`,
      localBountyId,
      p.externalPayoutId,
      p.amountCents,
      p.status,
      p.settledAt,
    );
    upserted += 1;
  }

  return { synced: remotePayouts.length, upserted };
}

export interface EarningsSummary {
  totalViews: number;
  totalEstNetCents: number;
  totalSettledPayoutCents: number;
  bounties: BountyEarningsRollup[];
}

export function getEarningsSummary(db: AutoClipDb): EarningsSummary {
  const bountyRows = db.db
    .prepare(
      `SELECT id AS bounty_id, type AS bounty_type, cpm_cents, per_post_cents,
              min_views, min_payout_cents, max_payout_cents, creator_fee_bps, remaining_budget_cents
       FROM bounties`,
    )
    .all() as Array<{
    bounty_id: string;
    bounty_type: EarningsBountyType;
    cpm_cents: number;
    per_post_cents: number;
    min_views: number;
    min_payout_cents: number | null;
    max_payout_cents: number | null;
    creator_fee_bps: number;
    remaining_budget_cents: number | null;
  }>;

  const pubStmt = db.db.prepare(
    `SELECT p.id AS publication_id, p.latest_views AS views,
            s.status AS submission_status, s.flagged AS submission_flagged
     FROM publications p
     LEFT JOIN submissions s ON s.publication_id = p.id
     WHERE p.bounty_id = ? AND p.status = 'published'`,
  );
  const payoutSumStmt = db.db.prepare(
    `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payouts WHERE bounty_id = ?`,
  );

  const rollups: BountyEarningsRollup[] = [];
  let totalViews = 0;
  let totalEstNetCents = 0;
  let totalSettledPayoutCents = 0;

  for (const b of bountyRows) {
    const pubs = (
      pubStmt.all(b.bounty_id) as Array<{
        publication_id: string;
        views: number;
        submission_status: PublicationEarningsInput['submissionStatus'] | null;
        submission_flagged: number | null;
      }>
    ).map((p) => ({
      publicationId: p.publication_id,
      views: p.views,
      submissionStatus: p.submission_status ?? 'not_submitted',
      submissionFlagged: p.submission_flagged === 1,
    }));

    const settledRow = payoutSumStmt.get(b.bounty_id) as { total: number };
    const settled = Number(settledRow?.total ?? 0);
    const rollup = rollupBountyEarnings(rowToBountyConfig(b), pubs, settled);
    rollups.push(rollup);

    totalViews += rollup.totalViews;
    totalEstNetCents += rollup.estNetCents ?? 0;
    totalSettledPayoutCents += settled;
  }

  return {
    totalViews,
    totalEstNetCents,
    totalSettledPayoutCents,
    bounties: rollups,
  };
}
