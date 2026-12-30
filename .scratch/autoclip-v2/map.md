---
label: wayfinder:map
status: open
---

# AutoClip v2 — Dashboard IA, Bounty Discovery, Source Hotspots & Cost Analytics

## Destination

Produce a build-ready **AutoClip v2 Spec** (`/to-spec`) layered cleanly on top of the existing v1 app, covering:
1. Reorganized 4-pillar dashboard navigation (**Overview** → **Bounties** [Joined + Explore Latest + per-Bounty performance drill-down] → **Clip Studio** [planning + iterating Clips] → **Cost** [overall & per-video cost + Net ROI]).
2. **Explore Latest Bounties** discovery alongside joined **Bounties**.
3. **Source Hotspot** extraction from **Source Asset** comments (timestamps ranked by likes/replies) and YouTube's "Most Replayed" heatmap, integrated into **Clip** planning.
4. **Cost Ledger Entry** metering for Gemini/Anthropic (and future metered adapters) with overall and per-**Clip**/**Publication** cost & ROI analytics.

## Notes

- **Domain:** AutoClip (local single-operator Whop Content Rewards clipping automation). Canonical vocabulary lives in `GLOSSARY.md` — use **Bounty** (not *campaign*), **Source Asset** (not *main video*), **Clip**, **Clip Version**, **Publication**, **Submission**, **Source Hotspot**, **Cost Ledger Entry**.
- **Skills every session should consult:** `grilling`, `domain-modeling`, `research` (for research tickets), `prototype` (for UI prototype tickets).
- **Standing preferences:**
  - Extend v1 cleanly; do not rewrite the v1 SQLite/worker/adapter spine.
  - Keep **Bounties** as the UI and code label (with "Joined" and "Explore Latest" sub-tabs).
  - Inside a Bounty detail view, show **Publications** & performance front-and-center plus attached **Source Assets** and pending **Clip Versions**.
  - Cost analytics tracks exact metered API spend (Gemini/Anthropic tokens + pluggable metered adapters) vs Est. Net Earnings (Net ROI).
  - Source Hotspots use a hybrid flow: extracted automatically, shown as clickable markers on a Source Asset timeline, and passed as high-priority signals to the LLM clip planner.

## Decisions so far

<!-- One line per closed ticket, linking to the ticket that holds the full decision -->

- [Explore Latest Bounties — Content Rewards Discovery API & MCP Research](issues/01-explore-bounties-source-research.md): Content Rewards MCP (`mcp.contentrewards.com/mcp`) only lists already-joined campaigns (`list_my_campaigns`, max limit 25) with no browse/join tools, but first-party robots-allowed Markdown Discover feeds (`contentrewards.com/c/discover/youtube.md`, `/c/campaigns/<uuid>.md`) power Explore Latest preview cards with native deep-link join + auto-sync ([report](research/01-explore-bounties.md)).
- [Source Asset Hotspots — YouTube Comment Timestamps & Most-Replayed Heatmap Research](issues/02-source-asset-hotspots-research.md): `yt-dlp --dump-single-json --skip-download` yields 100-bucket YouTube `heatmap` (`{start_time, end_time, value}`) + `chapters`; YouTube Data API v3 `commentThreads.list` (1 unit/100 comments, exact `likeCount` + `totalReplyCount`, `yt-dlp` fallback) extracts single-moment timestamps vs ≥3-timestamp chapter lists, weighted `1 + log1p(likeCount + 2 * totalReplyCount)` and clustered ±12s with heatmap peaks `>= 0.65` ([report](research/02-source-hotspots.md)).
- [Metered Cost Accounting — Gemini & Anthropic Token Usage & Pricing Research](issues/03-llm-cost-metering-pricing-research.md): Verified asymmetric Gemini (`promptTokenCount` includes cache, `candidatesTokenCount` excludes thoughts) vs Anthropic (`input_tokens` excludes cache, `output_tokens` includes thinking) usage fields, active model IDs/pricing, and integer nano-dollars (`10^-9` USD) with frozen per-row `rate_snapshot_json` for SQLite `cost_ledger` ([report](research/03-llm-cost-metering.md)).
- [Hotspot Scoring & Clip Studio Planning Flow](issues/04-hotspot-scoring-and-clip-planner-ux.md): Hybrid timeline in Clip Studio combining comment timestamp clusters (±12s, weighted `1 + log1p(likes + 2 * replies)`) and YouTube heatmap peaks (`>= 0.65`, ignoring `t=0`), with Pin/Exclude toggles and transcript-only fallback.
- [Explore Latest Bounties & Per-Bounty Performance Drill-Down](issues/05-explore-bounties-and-join-workflow.md): Joined + Explore Latest sub-tabs (first-party `.md` Discover feeds + native join link + sync) and Bounty Detail view with Publications performance, Source Assets, and pending Clip Versions.
- [Cost Analytics Tab & Net ROI Model](issues/06-cost-analytics-and-roi-reporting.md): Exact nano-dollar `cost_ledger` with overall/per-model/per-Bounty/per-Clip spend, Net ROI, and editable local price overrides.
- **Cloud-only clip storage (user add-on):** Pluggable S3-compatible `CloudMediaStorageAdapter` (e.g. Cloudflare R2 / S3) that uploads rendered Clip Versions to cloud and deletes local MP4 copies immediately after upload.

## Not yet specified

- **Non-YouTube Source Asset signals:** Whether Source Hotspot extraction should ever support Twitch VOD chat spikes or Rumble/Kick comments, or remain YouTube-only for v2.
- **Batch multi-Bounty planning:** Whether Clip Studio needs a queue view across multiple Source Assets at once or strictly focuses on one selected Bounty + Source Asset at a time.
- **Cost budget guardrails:** Whether exceeding a soft daily/per-Bounty API spend threshold should only warn in the Cost tab or pause automated `generate_clip` jobs.

## Out of scope

- **Local electricity / GPU amortization estimates:** Excluded from Cost analytics; track only exact metered external API spend.
- **Renaming Bounty → Campaign:** Excluded; `GLOSSARY.md` remains authoritative across code and UI.
- **Rewriting v1 backend or replacing v1 Ticket 08:** v2 layers strictly on top of the existing v1 codebase.
