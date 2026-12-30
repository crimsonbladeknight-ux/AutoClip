# 09: Views, Comments & Earnings Tracking Design

Type: grilling
Status: resolved
Blocked by: 01, 02

## Question

Given [01: Whop Content Rewards Integration & Submission Research](./01-whop-content-rewards-integration.md) and [02: YouTube Multi-Channel Upload, Analytics & Comments API Research](./02-youtube-multi-channel-upload-and-analytics-api.md), how should AutoClip:
1. Poll YouTube views (and viewer comments, if used for follow-up revisions) within the YouTube Data API quota budget across multiple **Channels**?
2. Compute **estimated earnings** per **Publication** and per **Bounty** (handling CPM rates, minimum view thresholds, per-video caps, and total campaign budget exhaustion) and reconcile against actual Whop payout/approval status?
3. Present performance history (snapshots over time vs latest totals) on the dashboard?

## Answer

### 1. Quota-Safe YouTube Polling Across Multiple Channels
All quota budgets track usage in SQLite and reset at **midnight Pacific Time (PT)**:
- **Views (`videos.batchGetStats` — dedicated 10,000 calls/day bucket, 1 unit/call, up to 50 IDs/call):**
  - Chunk active **Publications** into batches of 50 video IDs (use API key for public Shorts; per-**Channel** OAuth token only for unlisted/private).
  - Tiered cadence inside the 30-day Content Rewards tracking window:
    - **0–48h post-publish:** every **15 min** (catches early viral velocity and takedowns).
    - **Day 2–7:** every **1 hour**.
    - **Day 8–30:** every **6 hours**.
    - **>30 days (past `trackingWindowEndsAt`):** once **daily** (stop if **Bounty** is archived).
  - Hard daily safety cap: **9,000 calls/day** (10% headroom).
- **Viewer comments (`commentThreads.list` — shared 10,000 units/day bucket, 1 unit/call, 100 threads/page):**
  - Default **on-demand** when the operator clicks *Synthesize YouTube Comments* (up to 2 pages = 2 units).
  - Optional background sync for active **Publications** with `views >= 500`: max once every **6 hours**, 1 page (`order=relevance`), hard daily cap of **1,000 units/day** (10% of shared bucket).
- **YouTube Analytics API (`reports.query` — separate quota pool, 48–72h latency):**
  - Only invoked when a **Bounty** uses `country_rates`, at most **once/day** per **Channel** (up to 500 video IDs per request).

### 2. Estimated Earnings Math & Whop Payout Reconciliation
Implemented as a pure integer-cents domain module (`src/domain/earnings-and-tracking.ts`):
- **`cpm` Bounty:** If `views < minViews` → `0` (`below_min_views`). Else `rawGross = floor((views / 1000) * cpmCents)`. Apply `minPayoutCents` floor and `maxPayoutCents` cap, then deduct **10% creator fee** (`creatorFeeBps = 1000` default) → `estNetCents`.
- **`per_post` Bounty:** If `views >= minViews` → `grossCents = perPostCents` (default `creatorFeeBps = 0`), else `0`.
- **`pool` Bounty:** Denominator is unknown via Creator MCP → `estNetCents = null` (`pool_share_unknown`); show tracked views and rely on settled payouts.
- **Submission status override:** If `submission.status === 'rejected'` or `submission.flagged === true`, force `estNetCents = 0` and attach an explicit disqualification reason.
- **Bounty-level rollup & budget cap:** Aggregate per-**Publication** estimates by **Bounty**; if an operator-supplied `remainingBudgetCents` cap exists, clamp the **Bounty** total and flag `budgetCapApplied: true`.
- **Reconciliation:** Poll Content Rewards MCP `list_my_submissions` every **15 min** and `list_my_payouts` every **1 hour**. Dashboard always displays **Est. Net Earnings** alongside **Settled Payouts** (actual ~10-day settlement rounds: 7-day earning + 3-day hold) as separate columns so estimates never masquerade as guaranteed payouts.

### 3. Performance History (Snapshots + Latest Totals)
- **Latest totals** live denormalized on `publications` (`latest_views`, `est_gross_cents`, `est_net_cents`, `last_stats_polled_at`) for instant table/KPI queries.
- **Append-only snapshots** live in `publication_metric_snapshots` (`publication_id`, `polled_at`, `views`, `likes`, `comments`, `est_net_cents`) with **delta deduplication**: only append a row when `views` changed or ≥24h elapsed since the previous snapshot. Enables 24h velocity (views/hr) and 30-day window sparklines without SQLite bloat.
