---
id: 03
title: Metered Cost Accounting — Gemini & Anthropic Token Usage & Pricing Research
label: wayfinder:research
status: closed
assignee: research-agent
blocked_by: []
---

## Question

How should AutoClip accurately meter and price every LLM call into a **Cost Ledger Entry** across both **Google Gemini** (`gemini-2.5-flash`, `gemini-2.5-pro`) and **Anthropic Claude** (`claude-sonnet-4-20250514`, `claude-3-5-haiku-latest`)?

Specifically verify:
1. Exact response usage fields returned by the Gemini `generateContent` REST API (`usageMetadata`: `promptTokenCount`, `candidatesTokenCount`, `thoughtsTokenCount`, `cachedContentTokenCount`) and Anthropic Messages REST API (`usage`: `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`).
2. Current published per-million-token pricing (input, output, thinking/reasoning, cache read) for those 4 models.
3. Best practices for storing integer USD micro-cents (or nano-dollars) in SQLite and keeping a user-overridable local pricing table so historical **Cost Ledger Entries** remain immutable even if provider prices change.

## Resolution

Research completed and documented in [`.scratch/autoclip-v2/research/03-llm-cost-metering.md`](../research/03-llm-cost-metering.md).

### Concrete Recommendations
1. **Normalize provider usage asymmetrically before pricing:**
   - **Gemini (`generateContent`):** `uncached_input = max(0, promptTokenCount - (cachedContentTokenCount ?? 0)) + (toolUsePromptTokenCount ?? 0)`; `billable_output = (candidatesTokenCount ?? 0) + (thoughtsTokenCount ?? 0)`. Always record `modelVersion` alongside `requested_model`.
   - **Anthropic (`/v1/messages`):** `input_tokens` is already exclusive of cache tokens (do not subtract); split `cache_creation` by `ephemeral_5m_input_tokens` (1.25x) and `ephemeral_1h_input_tokens` (2.0x); `output_tokens` already includes `output_tokens_details.thinking_tokens` (store `thinking_tokens` for observability only, never double-bill).
2. **Store integer nano-dollars ($10^{-9}$ USD) in SQLite (`cost_nanodollars INTEGER`):**
   - Strictly better than micro-cents ($10^{-8}$ USD) because rates like `$0.075/MTok` (`gemini-3.8-flash` cache read) and `$0.125/MTok` (`gemini-2.5-pro` cache read / `claude-haiku-5-5` 5m cache write) become exact integers (`75` and `125` nano-dollars/token) with zero rounding on single-token calls and no overflow risk in JS or SQLite.
   - Keep `cost_ledger` append-only with a frozen `rate_snapshot_json` per row and resolve rates via `user_override -> builtin_defaults -> unknown` (logging raw tokens with `cost = 0` on unknown models).
3. **Migrate retired/deprecated default models in adapters:**
   - `gemini-2.5-flash` and `gemini-2.5-pro` auto-route since 2026-12-01 to `gemini-3.5-flash-lite` ($0.30/$2.50) and `gemini-3.8-flash` ($0.75/$3.75 through 2026-12-31, $1.50/$7.50 starting 2027-01-01).
   - `claude-sonnet-4-20250514` (retired 2026-06-15) and `claude-3-5-haiku-20241022` (retired 2026-02-19) return 404 on the first-party Claude API; migrate defaults to `claude-sonnet-5-6` ($2/$10) or `claude-sonnet-4-6` ($3/$15) and `claude-haiku-5-5` ($0.10/$0.50 $\le$ 100K) or `claude-haiku-4-5-20251001` ($1/$5), and drop `temperature: 0.2` for Claude 4.7+ compatibility.
