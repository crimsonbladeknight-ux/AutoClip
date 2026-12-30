import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AutoClipDb } from '../infra/db.ts';
import { createFakeAdapters } from '../infra/adapters.ts';
import {
  getEarningsSummary,
  pollDuePublicationStats,
  syncPayoutsFromContentRewards,
} from './tracking-service.ts';

function seedTrackingDb(db: AutoClipDb, count = 2) {
  const publishedAt = '2026-12-29T10:00:00.000Z';
  db.upsertBounty({
    id: 'b1',
    externalId: 'cmp_apex',
    name: 'Apex Podcast Clips',
    status: 'active',
    type: 'cpm',
    cpmCents: 250,
    minViews: 1000,
    maxPayoutCents: 10_000,
    creatorFeeBps: 1000,
    remainingBudgetCents: 15_000,
    rulesJson: '{}',
    updatedAt: publishedAt,
  });
  db.insertSourceAsset({ id: 'sa1', bountyId: 'b1', sourceUrl: 'https://youtu.be/src', createdAt: publishedAt });
  db.upsertChannel({
    id: 'ch1',
    youtubeChannelId: 'UC1',
    name: 'Main',
    linkedToContentRewards: true,
    tokenRef: 'yt_1',
    createdAt: publishedAt,
  });

  for (let i = 0; i < count; i++) {
    const cid = `c_${i}`;
    const vid = `v_${i}`;
    const pid = `pub_${i}`;
    db.insertClip({
      id: cid,
      bountyId: 'b1',
      sourceAssetId: 'sa1',
      startMs: i * 1000,
      endMs: i * 1000 + 30000,
      transcript: `clip ${i}`,
      status: 'published',
      createdAt: publishedAt,
    });
    db.insertClipVersion({
      id: vid,
      clipId: cid,
      versionNumber: 1,
      parentVersionId: null,
      kind: 'initial',
      status: 'published',
      recipeJson: '{}',
      changeSummary: 'init',
      createdAt: publishedAt,
    });
    db.insertPublication({
      id: pid,
      bountyId: 'b1',
      clipId: cid,
      clipVersionId: vid,
      channelId: 'ch1',
      status: 'published',
      youtubeVideoId: `yt_vid_${i}`,
      publishedAt,
    });
  }
}

describe('Ticket 07: Tiered YouTube stats polling, delta snapshots, earnings & payout reconciliation', () => {
  it('chunks 55 due Publications into 2 batchGetStats calls (50 + 5), deduplicates snapshots, and respects tiered 15m cadence', async () => {
    const db = new AutoClipDb(':memory:');
    seedTrackingDb(db, 55);
    let nowMs = Date.parse('2026-12-29T10:20:00.000Z'); // 20m post-publish → 15m tier
    const batchSizes: number[] = [];
    let viewBoost = 0;

    const adapters = createFakeAdapters({
      clock: { nowMs: () => nowMs },
      youtubeStats: {
        batchGetStats: async (ids) => {
          batchSizes.push(ids.length);
          return ids.map((id) => ({
            youtubeVideoId: id,
            views: 10_000 + viewBoost,
            likes: 200,
            comments: 15,
          }));
        },
        listCommentThreads: async () => [],
      },
    });

    // Poll 1: all 55 due → 2 batches (50, 5), 55 snapshots recorded
    const p1 = await pollDuePublicationStats({ db, adapters });
    assert.deepEqual(batchSizes, [50, 5]);
    assert.equal(p1.updatedPublications, 55);
    assert.equal(p1.snapshotsRecorded, 55);

    // Poll 2 (5 minutes later, < 15m tier): 0 due
    nowMs += 5 * 60_000;
    const p2 = await pollDuePublicationStats({ db, adapters });
    assert.equal(p2.dueCount, 0);
    assert.equal(p2.batchesAttempted, 0);

    // Poll 3 (15 minutes later, same views): updates last_stats_polled_at, 0 new snapshots (delta dedup!)
    nowMs += 15 * 60_000;
    const p3 = await pollDuePublicationStats({ db, adapters });
    assert.equal(p3.dueCount, 55);
    assert.equal(p3.snapshotsRecorded, 0);

    // Poll 4 (15 minutes later, views increased): 55 new snapshots appended
    nowMs += 15 * 60_000;
    viewBoost = 500;
    const p4 = await pollDuePublicationStats({ db, adapters });
    assert.equal(p4.snapshotsRecorded, 55);

    db.close();
  });

  it('enforces 9,000/day midnight-PT yt_batch_stats cap, clamps Bounty budget, and reconciles settled payouts', async () => {
    const db = new AutoClipDb(':memory:');
    seedTrackingDb(db, 2);
    const nowMs = Date.parse('2026-12-29T10:20:00.000Z');
    const adapters = createFakeAdapters({
      clock: { nowMs: () => nowMs },
      youtubeStats: {
        batchGetStats: async (ids) =>
          ids.map((id) => ({ youtubeVideoId: id, views: 40_000, likes: 100, comments: 5 })),
        listCommentThreads: async () => [],
      },
      bountySource: {
        listJoinedBounties: async () => [],
        createSubmission: async () => ({ externalSubmissionId: 's1' }),
        listSubmissions: async () => [],
        listPayouts: async () => [
          {
            externalPayoutId: 'whop_pay_1',
            externalBountyId: 'cmp_apex',
            amountCents: 6500,
            status: 'paid',
            settledAt: '2026-12-29T09:00:00.000Z',
          },
        ],
      },
    });

    await pollDuePublicationStats({ db, adapters });
    const synced = await syncPayoutsFromContentRewards({ db, adapters });
    assert.deepEqual(synced, { synced: 1, upserted: 1 });

    // 2 pubs × 40k views × $2.50 CPM = $100 gross each (capped at $100/pub = $200 total),
    // clamped by remainingBudgetCents ($150 = 15,000 cents) → $135 net (13,500 cents)
    const summary = getEarningsSummary(db);
    assert.equal(summary.totalViews, 80_000);
    assert.equal(summary.totalEstNetCents, 13_500);
    assert.equal(summary.totalSettledPayoutCents, 6_500);
    assert.equal(summary.bounties[0].budgetCapApplied, true);

    // Exhaust 9,000/day yt_batch_stats quota (1 already used)
    assert.equal(db.tryConsumeQuota('yt_batch_stats', nowMs, 8_999), true);
    const blocked = await pollDuePublicationStats({ db, adapters, forceAll: true });
    assert.equal(blocked.quotaExhausted, true);
    assert.equal(blocked.batchesAttempted, 0);

    db.close();
  });
});
