import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AutoClipDb } from '../infra/db.ts';
import {
  getCostSummary,
  normalizeAnthropicUsage,
  normalizeGeminiUsage,
  recordCostLedgerEntry,
  upsertModelPriceOverride,
} from './cost-service.ts';

describe('Cost Ledger & Net ROI service (exact nano-dollars)', () => {
  it('handles Gemini vs Anthropic usage field asymmetry accurately without double-billing', () => {
    // Gemini: promptTokenCount (1000) INCLUDES cached (400) -> 600 uncached; candidates (200) EXCLUDES thoughts (300) -> 500 output
    const gem = normalizeGeminiUsage({
      promptTokenCount: 1000,
      cachedContentTokenCount: 400,
      candidatesTokenCount: 200,
      thoughtsTokenCount: 300,
    });
    assert.deepEqual(gem, {
      uncachedInputTokens: 600,
      billableOutputTokens: 500,
      thinkingTokens: 300,
      cacheReadTokens: 400,
    });

    // Anthropic: input_tokens (600) EXCLUDES cache; output_tokens (500) INCLUDES thinking (300)
    const ant = normalizeAnthropicUsage({
      input_tokens: 600,
      output_tokens: 500,
      cache_read_input_tokens: 400,
      cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 50 },
      output_tokens_details: { thinking_tokens: 300 },
    });
    assert.equal(ant.uncachedInputTokens, 600);
    assert.equal(ant.billableOutputTokens, 500);
    assert.equal(ant.cacheReadTokens, 400);
    assert.equal(ant.cacheWrite5mTokens, 100);
    assert.equal(ant.cacheWrite1hTokens, 50);
  });

  it('records immutable nano-dollar cost entries, respects price overrides, and computes Net ROI', () => {
    const db = new AutoClipDb(':memory:');
    try {
      const now = '2026-12-29T12:00:00Z';
      db.upsertBounty({ id: 'b1', name: 'Apex', status: 'active', type: 'cpm', rulesJson: '{}', updatedAt: now });
      db.db.prepare(`INSERT INTO source_assets (id, bounty_id, created_at) VALUES ('sa1','b1',?)`).run(now);
      db.db.prepare(`INSERT INTO channels (id, youtube_channel_id, name, token_ref, created_at) VALUES ('ch1','UC1','Main','t',?)`).run(now);
      db.db.prepare(`INSERT INTO clips (id, bounty_id, source_asset_id, start_ms, end_ms, transcript, status, created_at) VALUES ('c1','b1','sa1',0,30000,'hi','published',?)`).run(now);
      db.db.prepare(`INSERT INTO clip_versions (id, clip_id, version_number, kind, status, recipe_json, change_summary, created_at) VALUES ('v1','c1',1,'initial','published','{"hook":"Wild Moment"}','init',?)`).run(now);
      db.db
        .prepare(
          `INSERT INTO publications (id, bounty_id, clip_id, clip_version_id, channel_id, status, youtube_video_id, latest_views, est_net_cents, published_at)
           VALUES ('p1','b1','c1','v1','ch1','published','yt1',100000,18000,?)`,
        )
        .run(now);

      // Single-token call on gemini-3.8-flash ($0.75/MTok = 750 nano-dollars/token, $0.075 cache = 75) -> exact integer, never rounds to 0!
      const tiny = recordCostLedgerEntry(
        db,
        {
          provider: 'gemini',
          model: 'gemini-3.8-flash',
          operation: 'select_clips',
          bountyId: 'b1',
          clipId: 'c1',
          clipVersionId: 'v1',
          uncachedInputTokens: 1,
          billableOutputTokens: 0,
          cacheReadTokens: 1,
        },
        now,
      );
      assert.equal(tiny.costNanodollars, 825); // 750 + 75

      // Override claude-sonnet-5-6 rate and record 1M input + 1M output -> $12.00
      upsertModelPriceOverride(
        db,
        { model: 'claude-sonnet-5-6', provider: 'anthropic', inputPerMtokUsd: 4.0, outputPerMtokUsd: 8.0, cacheReadPerMtokUsd: 0.2 },
        now,
      );
      const large = recordCostLedgerEntry(
        db,
        {
          provider: 'anthropic',
          model: 'claude-sonnet-5-6',
          operation: 'patch_recipe',
          bountyId: 'b1',
          clipId: 'c1',
          clipVersionId: 'v1',
          uncachedInputTokens: 1_000_000,
          billableOutputTokens: 1_000_000,
        },
        now,
      );
      assert.equal(large.costUsd, 12);

      const summary = getCostSummary(db);
      assert.equal(summary.totals.totalCalls, 2);
      assert.equal(summary.totals.totalEarningsUsd, 180);
      assert.ok(summary.totals.netRoiUsd > 167.99 && summary.totals.netRoiUsd <= 168);
      assert.equal(summary.byModel.length, 2);
      assert.equal(summary.byBounty[0].bountyId, 'b1');
      assert.equal(summary.byClip[0].hook, 'Wild Moment');
    } finally {
      db.close();
    }
  });
});
