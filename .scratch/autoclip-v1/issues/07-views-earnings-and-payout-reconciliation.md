# 07: Tiered YouTube View Polling, Earnings Calculator & Payout Reconciliation

**What to build:** Run quota-safe `videos.batchGetStats` polling across all tracked **Publications** (batched 50 IDs/call, tiered cadence: 15m for 0–48h, 1h for 2–7d, 6h for 8–30d, 24h after 30d or stopped if archived, 9k/day midnight-PT cap), persist latest counters plus delta-deduped `publication_metric_snapshots`, compute integer-cents estimated net earnings per **Publication** and per **Bounty** (CPM/per-post/pool, 10% creator fee, min views, min/max payout caps, rejected/bot-flagged zeroing, optional remaining-budget cap), poll `list_my_payouts` hourly, and drive live KPI cards, area/donut charts, and performance tables in **Dashboard**, **Split Studio**, and **Analytics**.

**Blocked by:** 06: 30-Minute Content Rewards Submission & Idempotent Retry Loop

**Status:** resolved

- [ ] `poll_stats` chunks due **Publications** into batches of 50 YouTube IDs, enforces the 9,000/day midnight-PT `yt_batch_stats` cap, and appends metric snapshots only when views change or 24h elapses.
- [ ] Estimated net earnings accurately reflect `cpm` (10% fee, min views, min/max caps), `per_post` (0% fee), `pool` (`null` / unknown-share badge), rejected/flagged zeroing, and optional **Bounty** budget caps.
- [ ] Hourly `list_my_payouts` sync stores settled payouts and displays **Est. Net Earnings** alongside **Settled Payouts** as separate columns in the UI.
- [ ] **Dashboard** KPIs, charts, and **Split Studio** bottom performance strip render real aggregated numbers from SQLite.
- [ ] Verified with deterministic fake `Clock`, `YouTubeStatsAdapter`, and `BountySourceAdapter` integration tests.
