import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePublicationEarnings,
  rollupBountyEarnings,
  nextStatsPollIntervalMs,
  chunkVideoIds,
  shouldRecordMetricSnapshot,
} from './earnings-and-tracking.ts';

describe('earnings-and-tracking', () => {
  it('computes CPM earnings with 10% creator fee, minViews, minPayout, and maxPayout caps', () => {
    const cfg = { id: 'b1', type: 'cpm' as const, cpmCents: 250, minViews: 1000, minPayoutCents: 500, maxPayoutCents: 10_000 };

    const belowViews = calculatePublicationEarnings(cfg, { publicationId: 'p1', views: 999, submissionStatus: 'approved', submissionFlagged: false });
    assert.equal(belowViews.estNetCents, 0);
    assert.equal(belowViews.reason, 'below_min_views');

    const belowMinPayout = calculatePublicationEarnings(cfg, { publicationId: 'p2', views: 1500, submissionStatus: 'approved', submissionFlagged: false });
    assert.equal(belowMinPayout.estNetCents, 0);
    assert.equal(belowMinPayout.reason, 'below_min_payout');

    const normal = calculatePublicationEarnings(cfg, { publicationId: 'p3', views: 10_000, submissionStatus: 'approved', submissionFlagged: false });
    assert.equal(normal.estGrossCents, 2500);
    assert.equal(normal.creatorFeeCents, 250);
    assert.equal(normal.estNetCents, 2250);

    const capped = calculatePublicationEarnings(cfg, { publicationId: 'p4', views: 100_000, submissionStatus: 'approved', submissionFlagged: false });
    assert.equal(capped.estGrossCents, 10_000);
    assert.equal(capped.estNetCents, 9_000);
    assert.equal(capped.reason, 'capped_at_max_payout');
  });

  it('zeroes rejected or bot-flagged submissions and handles per_post / pool bounties', () => {
    const cpm = { id: 'b1', type: 'cpm' as const, cpmCents: 300 };
    assert.equal(calculatePublicationEarnings(cpm, { publicationId: 'p1', views: 50_000, submissionStatus: 'rejected', submissionFlagged: false }).reason, 'submission_rejected');
    assert.equal(calculatePublicationEarnings(cpm, { publicationId: 'p2', views: 50_000, submissionStatus: 'pending', submissionFlagged: true }).reason, 'bot_score_flagged');

    const perPost = calculatePublicationEarnings({ id: 'b2', type: 'per_post', perPostCents: 2500, minViews: 2000 }, { publicationId: 'p3', views: 2500, submissionStatus: 'approved', submissionFlagged: false });
    assert.equal(perPost.estNetCents, 2500);
    assert.equal(perPost.creatorFeeCents, 0);

    const pool = calculatePublicationEarnings({ id: 'b3', type: 'pool' }, { publicationId: 'p4', views: 20_000, submissionStatus: 'approved', submissionFlagged: false });
    assert.equal(pool.estNetCents, null);
    assert.equal(pool.reason, 'pool_share_unknown');
  });

  it('clamps Bounty rollup to optional remainingBudgetCents cap', () => {
    const rollup = rollupBountyEarnings(
      { id: 'b1', type: 'cpm', cpmCents: 200, remainingBudgetCents: 3000 },
      [
        { publicationId: 'p1', views: 10_000, submissionStatus: 'approved', submissionFlagged: false },
        { publicationId: 'p2', views: 15_000, submissionStatus: 'approved', submissionFlagged: false },
      ],
      1200,
    );
    assert.equal(rollup.budgetCapApplied, true);
    assert.equal(rollup.estGrossCents, 3000);
    assert.equal(rollup.estNetCents, 2700);
    assert.equal(rollup.settledPayoutCents, 1200);
  });

  it('schedules tiered stats polling, chunks video IDs by 50, and deduplicates snapshots', () => {
    const H = 3_600_000;
    assert.equal(nextStatsPollIntervalMs(2 * H), 15 * 60_000);
    assert.equal(nextStatsPollIntervalMs(72 * H), 60 * 60_000);
    assert.equal(nextStatsPollIntervalMs(15 * 24 * H), 6 * H);
    assert.equal(nextStatsPollIntervalMs(35 * 24 * H, false), 24 * H);
    assert.equal(nextStatsPollIntervalMs(35 * 24 * H, true), null);

    const ids = Array.from({ length: 105 }, (_, i) => `v${i}`);
    const chunks = chunkVideoIds([...ids, 'v0']);
    assert.deepEqual(chunks.map((c) => c.length), [50, 50, 5]);

    assert.equal(shouldRecordMetricSnapshot(null, { views: 100, polledAtMs: 0 }), true);
    assert.equal(shouldRecordMetricSnapshot({ views: 100, polledAtMs: 0 }, { views: 100, polledAtMs: 2 * H }), false);
    assert.equal(shouldRecordMetricSnapshot({ views: 100, polledAtMs: 0 }, { views: 101, polledAtMs: 2 * H }), true);
    assert.equal(shouldRecordMetricSnapshot({ views: 100, polledAtMs: 0 }, { views: 100, polledAtMs: 24 * H }), true);
  });
});
