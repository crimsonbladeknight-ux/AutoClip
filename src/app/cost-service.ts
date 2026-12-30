import crypto from 'node:crypto';
import type { AutoClipDb } from '../infra/db.ts';

/**
 * Exact integer nano-dollar pricing (1 USD = 1_000_000_000 nano-dollars).
 * Per-1M-token USD rate * 1_000 = nano-dollars per token.
 * E.g. $0.30/MTok = 300 nano-dollars/token; $0.075/MTok = 75 nano-dollars/token.
 */
export const NANODOLLARS_PER_USD = 1_000_000_000;

export interface ModelRateCard {
  provider: 'gemini' | 'anthropic' | string;
  model: string;
  /** USD per 1M input tokens */
  inputPerMtokUsd: number;
  /** USD per 1M output/thinking tokens */
  outputPerMtokUsd: number;
  /** USD per 1M cache-read input tokens */
  cacheReadPerMtokUsd: number;
  /** USD per 1M 5-minute cache write tokens (Anthropic 1.25x) */
  cacheWrite5mPerMtokUsd?: number;
  /** USD per 1M 1-hour cache write tokens (Anthropic 2.0x) */
  cacheWrite1hPerMtokUsd?: number;
  isOverride?: boolean;
}

export const BUILTIN_MODEL_RATES: Record<string, ModelRateCard> = {
  'gemini-3.5-flash-lite': {
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    inputPerMtokUsd: 0.3,
    outputPerMtokUsd: 2.5,
    cacheReadPerMtokUsd: 0.03,
  },
  'gemini-3.8-flash': {
    provider: 'gemini',
    model: 'gemini-3.8-flash',
    inputPerMtokUsd: 0.75,
    outputPerMtokUsd: 3.75,
    cacheReadPerMtokUsd: 0.075,
  },
  'gemini-2.5-flash': {
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    inputPerMtokUsd: 0.3,
    outputPerMtokUsd: 2.5,
    cacheReadPerMtokUsd: 0.03,
  },
  'gemini-2.5-pro': {
    provider: 'gemini',
    model: 'gemini-2.5-pro',
    inputPerMtokUsd: 1.25,
    outputPerMtokUsd: 10.0,
    cacheReadPerMtokUsd: 0.125,
  },
  'claude-sonnet-5-6': {
    provider: 'anthropic',
    model: 'claude-sonnet-5-6',
    inputPerMtokUsd: 2.0,
    outputPerMtokUsd: 10.0,
    cacheReadPerMtokUsd: 0.1,
    cacheWrite5mPerMtokUsd: 2.5,
    cacheWrite1hPerMtokUsd: 4.0,
  },
  'claude-haiku-5-5': {
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    inputPerMtokUsd: 0.1,
    outputPerMtokUsd: 0.5,
    cacheReadPerMtokUsd: 0.01,
    cacheWrite5mPerMtokUsd: 0.125,
    cacheWrite1hPerMtokUsd: 0.2,
  },
  'claude-sonnet-4-6': {
    provider: 'anthropic',
    model: 'claude-sonnet-4-6',
    inputPerMtokUsd: 3.0,
    outputPerMtokUsd: 15.0,
    cacheReadPerMtokUsd: 0.3,
    cacheWrite5mPerMtokUsd: 3.75,
    cacheWrite1hPerMtokUsd: 6.0,
  },
};

export interface LlmUsageEvent {
  provider: 'gemini' | 'anthropic';
  model: string;
  resolvedModel?: string;
  operation: string;
  bountyId?: string | null;
  clipId?: string | null;
  clipVersionId?: string | null;
  /** Raw uncached input tokens (already normalized for provider asymmetry) */
  uncachedInputTokens: number;
  /** Total billable output tokens (includes thinking tokens exactly once) */
  billableOutputTokens: number;
  thinkingTokens?: number;
  cacheReadTokens?: number;
  cacheWrite5mTokens?: number;
  cacheWrite1hTokens?: number;
}

/**
 * Normalize Gemini `usageMetadata`:
 * - `promptTokenCount` INCLUDES `cachedContentTokenCount` -> subtract cache read
 * - `candidatesTokenCount` EXCLUDES `thoughtsTokenCount` -> add both for output billing
 */
export function normalizeGeminiUsage(meta: {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  cachedContentTokenCount?: number;
}): Pick<LlmUsageEvent, 'uncachedInputTokens' | 'billableOutputTokens' | 'thinkingTokens' | 'cacheReadTokens'> {
  const prompt = Math.max(0, Number(meta.promptTokenCount ?? 0));
  const cached = Math.max(0, Number(meta.cachedContentTokenCount ?? 0));
  const candidates = Math.max(0, Number(meta.candidatesTokenCount ?? 0));
  const thoughts = Math.max(0, Number(meta.thoughtsTokenCount ?? 0));
  return {
    uncachedInputTokens: Math.max(0, prompt - cached),
    billableOutputTokens: candidates + thoughts,
    thinkingTokens: thoughts,
    cacheReadTokens: cached,
  };
}

/**
 * Normalize Anthropic `/v1/messages` `usage`:
 * - `input_tokens` EXCLUDES cache read/write -> do NOT subtract
 * - `output_tokens` INCLUDES `thinking_tokens` -> do NOT double-bill
 */
export function normalizeAnthropicUsage(usage: {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: {
    ephemeral_5m_input_tokens?: number;
    ephemeral_1h_input_tokens?: number;
  };
  output_tokens_details?: {
    thinking_tokens?: number;
  };
}): Pick<
  LlmUsageEvent,
  | 'uncachedInputTokens'
  | 'billableOutputTokens'
  | 'thinkingTokens'
  | 'cacheReadTokens'
  | 'cacheWrite5mTokens'
  | 'cacheWrite1hTokens'
> {
  const inputTokens = Math.max(0, Number(usage.input_tokens ?? 0));
  const outputTokens = Math.max(0, Number(usage.output_tokens ?? 0));
  const cacheRead = Math.max(0, Number(usage.cache_read_input_tokens ?? 0));
  const cacheWrite5m = Math.max(
    0,
    Number(usage.cache_creation?.ephemeral_5m_input_tokens ?? usage.cache_creation_input_tokens ?? 0),
  );
  const cacheWrite1h = Math.max(0, Number(usage.cache_creation?.ephemeral_1h_input_tokens ?? 0));
  const thinking = Math.max(0, Number(usage.output_tokens_details?.thinking_tokens ?? 0));
  return {
    uncachedInputTokens: inputTokens,
    billableOutputTokens: outputTokens,
    thinkingTokens: thinking,
    cacheReadTokens: cacheRead,
    cacheWrite5mTokens: cacheWrite5m,
    cacheWrite1hTokens: cacheWrite1h,
  };
}

export function resolveRateCard(db: AutoClipDb, provider: string, model: string): ModelRateCard {
  const override = db.db
    .prepare(
      `SELECT model, provider, input_per_mtok_nanodollars, output_per_mtok_nanodollars, cache_read_per_mtok_nanodollars
       FROM model_price_overrides WHERE model = ?`,
    )
    .get(model) as
    | {
        model: string;
        provider: string;
        input_per_mtok_nanodollars: number;
        output_per_mtok_nanodollars: number;
        cache_read_per_mtok_nanodollars: number;
      }
    | undefined;

  if (override) {
    const inputPerMtokUsd = override.input_per_mtok_nanodollars / NANODOLLARS_PER_USD;
    const outputPerMtokUsd = override.output_per_mtok_nanodollars / NANODOLLARS_PER_USD;
    const cacheReadPerMtokUsd = override.cache_read_per_mtok_nanodollars / NANODOLLARS_PER_USD;
    return {
      provider: override.provider,
      model: override.model,
      inputPerMtokUsd,
      outputPerMtokUsd,
      cacheReadPerMtokUsd,
      cacheWrite5mPerMtokUsd: inputPerMtokUsd * 1.25,
      cacheWrite1hPerMtokUsd: inputPerMtokUsd * 2.0,
      isOverride: true,
    };
  }

  const builtin = BUILTIN_MODEL_RATES[model];
  if (builtin) return { ...builtin, isOverride: false };

  return {
    provider,
    model,
    inputPerMtokUsd: 0,
    outputPerMtokUsd: 0,
    cacheReadPerMtokUsd: 0,
    isOverride: false,
  };
}

export function computeCostNanodollars(event: LlmUsageEvent, rate: ModelRateCard): number {
  const perToken = (usdPerMtok: number) => Math.round(usdPerMtok * 1000);
  const inputCost = event.uncachedInputTokens * perToken(rate.inputPerMtokUsd);
  const outputCost = event.billableOutputTokens * perToken(rate.outputPerMtokUsd);
  const cacheReadCost = (event.cacheReadTokens ?? 0) * perToken(rate.cacheReadPerMtokUsd);
  const write5mRate = rate.cacheWrite5mPerMtokUsd ?? rate.inputPerMtokUsd * 1.25;
  const write1hRate = rate.cacheWrite1hPerMtokUsd ?? rate.inputPerMtokUsd * 2.0;
  const cacheWrite5mCost = (event.cacheWrite5mTokens ?? 0) * perToken(write5mRate);
  const cacheWrite1hCost = (event.cacheWrite1hTokens ?? 0) * perToken(write1hRate);
  return Math.round(inputCost + outputCost + cacheReadCost + cacheWrite5mCost + cacheWrite1hCost);
}

export function recordCostLedgerEntry(
  db: AutoClipDb,
  event: LlmUsageEvent,
  nowIso: string,
): { id: string; costNanodollars: number; costUsd: number } {
  const resolvedModel = event.resolvedModel ?? event.model;
  const rate = resolveRateCard(db, event.provider, resolvedModel);
  const costNanodollars = computeCostNanodollars(event, rate);
  const id = `cost_${crypto.randomUUID().slice(0, 12)}`;

  db.db
    .prepare(
      `INSERT INTO cost_ledger (
        id, provider, model, resolved_model, operation,
        bounty_id, clip_id, clip_version_id,
        input_tokens, output_tokens, thinking_tokens,
        cache_read_tokens, cache_write_5m_tokens, cache_write_1h_tokens,
        cost_nanodollars, rate_snapshot_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      event.provider,
      event.model,
      resolvedModel,
      event.operation,
      event.bountyId ?? null,
      event.clipId ?? null,
      event.clipVersionId ?? null,
      event.uncachedInputTokens,
      event.billableOutputTokens,
      event.thinkingTokens ?? 0,
      event.cacheReadTokens ?? 0,
      event.cacheWrite5mTokens ?? 0,
      event.cacheWrite1hTokens ?? 0,
      costNanodollars,
      JSON.stringify(rate),
      nowIso,
    );

  return {
    id,
    costNanodollars,
    costUsd: costNanodollars / NANODOLLARS_PER_USD,
  };
}

export function listAllModelRates(db: AutoClipDb): ModelRateCard[] {
  const models = new Set<string>(Object.keys(BUILTIN_MODEL_RATES));
  const overrides = db.db
    .prepare(`SELECT model FROM model_price_overrides`)
    .all() as Array<{ model: string }>;
  for (const row of overrides) models.add(row.model);

  return Array.from(models)
    .sort()
    .map((model) => resolveRateCard(db, BUILTIN_MODEL_RATES[model]?.provider ?? 'custom', model));
}

export function upsertModelPriceOverride(
  db: AutoClipDb,
  input: {
    model: string;
    provider?: string;
    inputPerMtokUsd: number;
    outputPerMtokUsd: number;
    cacheReadPerMtokUsd?: number;
  },
  nowIso: string,
): ModelRateCard[] {
  const provider = input.provider ?? BUILTIN_MODEL_RATES[input.model]?.provider ?? 'custom';
  db.db
    .prepare(
      `INSERT INTO model_price_overrides (
        model, provider, input_per_mtok_nanodollars, output_per_mtok_nanodollars, cache_read_per_mtok_nanodollars, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(model) DO UPDATE SET
        provider = excluded.provider,
        input_per_mtok_nanodollars = excluded.input_per_mtok_nanodollars,
        output_per_mtok_nanodollars = excluded.output_per_mtok_nanodollars,
        cache_read_per_mtok_nanodollars = excluded.cache_read_per_mtok_nanodollars,
        updated_at = excluded.updated_at`,
    )
    .run(
      input.model,
      provider,
      Math.round(input.inputPerMtokUsd * NANODOLLARS_PER_USD),
      Math.round(input.outputPerMtokUsd * NANODOLLARS_PER_USD),
      Math.round((input.cacheReadPerMtokUsd ?? 0) * NANODOLLARS_PER_USD),
      nowIso,
    );
  return listAllModelRates(db);
}

export function getCostSummary(db: AutoClipDb) {
  const totalsRow = db.db
    .prepare(
      `SELECT COUNT(*) as calls,
              COALESCE(SUM(input_tokens), 0) as input_tokens,
              COALESCE(SUM(output_tokens), 0) as output_tokens,
              COALESCE(SUM(cost_nanodollars), 0) as cost_nanodollars
       FROM cost_ledger`,
    )
    .get() as { calls: number; input_tokens: number; output_tokens: number; cost_nanodollars: number };

  const earningsRow = db.db
    .prepare(`SELECT COALESCE(SUM(COALESCE(est_net_cents, 0)), 0) as total_net_cents FROM publications`)
    .get() as { total_net_cents: number };

  const totalCostUsd = Number(totalsRow.cost_nanodollars) / NANODOLLARS_PER_USD;
  const totalEarningsUsd = Number(earningsRow.total_net_cents) / 100;
  const netRoiUsd = Number((totalEarningsUsd - totalCostUsd).toFixed(6));
  const roiMultiple = totalCostUsd > 0 ? Number((totalEarningsUsd / totalCostUsd).toFixed(2)) : null;

  const byModelRows = db.db
    .prepare(
      `SELECT provider, resolved_model as model, COUNT(*) as calls,
              COALESCE(SUM(input_tokens), 0) as input_tokens,
              COALESCE(SUM(output_tokens), 0) as output_tokens,
              COALESCE(SUM(cost_nanodollars), 0) as cost_nanodollars
       FROM cost_ledger
       GROUP BY provider, resolved_model
       ORDER BY cost_nanodollars DESC`,
    )
    .all() as Array<Record<string, unknown>>;

  const byBountyRows = db.db
    .prepare(
      `SELECT b.id as bounty_id, b.name as bounty_name,
              COALESCE((SELECT SUM(cost_nanodollars) FROM cost_ledger cl WHERE cl.bounty_id = b.id), 0) as cost_nanodollars,
              COALESCE((SELECT SUM(COALESCE(est_net_cents, 0)) FROM publications p WHERE p.bounty_id = b.id), 0) as earnings_cents,
              (SELECT COUNT(*) FROM clips c WHERE c.bounty_id = b.id) as clip_count
       FROM bounties b
       ORDER BY cost_nanodollars DESC, earnings_cents DESC`,
    )
    .all() as Array<Record<string, unknown>>;

  const byClipRows = db.db
    .prepare(
      `SELECT c.id as clip_id, c.bounty_id, c.status,
              COALESCE((SELECT json_extract(cv.recipe_json, '$.hook') FROM clip_versions cv WHERE cv.clip_id = c.id ORDER BY cv.version_number DESC LIMIT 1), 'Untitled clip') as hook,
              (SELECT COUNT(*) FROM clip_versions cv WHERE cv.clip_id = c.id) as version_count,
              COALESCE((SELECT SUM(cost_nanodollars) FROM cost_ledger cl WHERE cl.clip_id = c.id), 0) as cost_nanodollars,
              COALESCE((SELECT SUM(latest_views) FROM publications p WHERE p.clip_id = c.id), 0) as views,
              COALESCE((SELECT SUM(COALESCE(est_net_cents, 0)) FROM publications p WHERE p.clip_id = c.id), 0) as earnings_cents
       FROM clips c
       ORDER BY cost_nanodollars DESC, views DESC
       LIMIT 100`,
    )
    .all() as Array<Record<string, unknown>>;

  return {
    totals: {
      totalCostUsd: Number(totalCostUsd.toFixed(6)),
      totalCostNanodollars: Number(totalsRow.cost_nanodollars),
      totalEarningsUsd: Number(totalEarningsUsd.toFixed(2)),
      netRoiUsd,
      roiMultiple,
      totalCalls: Number(totalsRow.calls),
      totalInputTokens: Number(totalsRow.input_tokens),
      totalOutputTokens: Number(totalsRow.output_tokens),
    },
    byModel: byModelRows.map((r) => ({
      provider: String(r.provider),
      model: String(r.model),
      calls: Number(r.calls),
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      costUsd: Number((Number(r.cost_nanodollars) / NANODOLLARS_PER_USD).toFixed(6)),
    })),
    byBounty: byBountyRows.map((r) => {
      const costUsd = Number(r.cost_nanodollars) / NANODOLLARS_PER_USD;
      const earningsUsd = Number(r.earnings_cents) / 100;
      return {
        bountyId: String(r.bounty_id),
        bountyName: String(r.bounty_name),
        costUsd: Number(costUsd.toFixed(6)),
        earningsUsd: Number(earningsUsd.toFixed(2)),
        netRoiUsd: Number((earningsUsd - costUsd).toFixed(6)),
        clipCount: Number(r.clip_count),
      };
    }),
    byClip: byClipRows.map((r) => {
      const costUsd = Number(r.cost_nanodollars) / NANODOLLARS_PER_USD;
      const earningsUsd = Number(r.earnings_cents) / 100;
      return {
        clipId: String(r.clip_id),
        bountyId: String(r.bounty_id),
        hook: String(r.hook ?? 'Untitled clip'),
        status: String(r.status),
        views: Number(r.views),
        versionCount: Number(r.version_count),
        costUsd: Number(costUsd.toFixed(6)),
        earningsUsd: Number(earningsUsd.toFixed(2)),
        netRoiUsd: Number((earningsUsd - costUsd).toFixed(6)),
      };
    }),
  };
}
