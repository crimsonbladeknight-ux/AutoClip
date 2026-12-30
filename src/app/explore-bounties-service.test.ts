import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ExploreBountiesService, parseExploreMarkdownFeed } from './explore-bounties-service.ts';

describe('Explore Latest Bounties service (first-party Content Rewards .md feeds)', () => {
  it('parses Content Rewards markdown discover links, CPM, budgets, and platforms', () => {
    const md = `
# Discover YouTube Bounties
- [Apex Creator Podcast Clips](https://contentrewards.com/c/campaigns/cmp_abc123) — $2.50/1k CPM · Budget $15k · Remaining $8.2k · YouTube Shorts & TikTok
- [Tech Founders Daily](/c/campaigns/cmp_xyz789) — $1.80 per 1k · Pool $5,000 · YouTube
`;
    const items = parseExploreMarkdownFeed(md);
    assert.equal(items.length, 2);
    assert.equal(items[0].id, 'cmp_abc123');
    assert.equal(items[0].cpmCents, 250);
    assert.equal(items[0].budgetCents, 1_500_000);
    assert.equal(items[0].remainingBudgetCents, 820_000);
    assert.deepEqual(items[0].platforms, ['YouTube', 'TikTok']);

    assert.equal(items[1].id, 'cmp_xyz789');
    assert.equal(items[1].url, 'https://contentrewards.com/c/campaigns/cmp_xyz789');
    assert.equal(items[1].cpmCents, 180);
  });

  it('caches feed responses within TTL, filters by query, and falls back gracefully offline', async () => {
    let calls = 0;
    const svc = new ExploreBountiesService({
      ttlMs: 60_000,
      nowMs: () => 1_700_000_000_000,
      fetchImpl: async () => {
        calls += 1;
        return new Response(
          '- [Fitness Clips](/c/campaigns/cmp_fit1) — $3.00/1k CPM · YouTube\n- [Crypto News](/c/campaigns/cmp_cry2) — $1.50/1k CPM · YouTube',
          { status: 200 },
        );
      },
    });

    const first = await svc.explore();
    assert.equal(first.items.length, 2);
    assert.equal(first.cached, false);

    const second = await svc.explore({ query: 'fitness' });
    assert.equal(second.items.length, 1);
    assert.equal(second.items[0].id, 'cmp_fit1');
    assert.equal(second.cached, true);
    assert.equal(calls, 1);

    const offlineSvc = new ExploreBountiesService({
      fetchImpl: async () => {
        throw new Error('network down');
      },
    });
    const fallback = await offlineSvc.explore();
    assert.equal(fallback.items.length, 0);
    assert.equal(fallback.fallbackOnly, true);
    assert.equal(fallback.sourceUrl, 'https://contentrewards.com/c/discover/youtube');
  });
});
