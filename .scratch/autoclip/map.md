# AutoClip v1 Wayfinder Map

Labels: `wayfinder:map`

## Destination

A build-ready v1 spec (ready to hand off to `/to-spec` → `/to-tickets`) for **AutoClip**: a local, single-operator, TypeScript-first web app + worker that ingests Whop Content Rewards bounties, generates non-duplicate Clip Versions via an in-house pipeline, runs a human approval and comment-driven revision/re-make loop, publishes approved versions to multiple YouTube channels, submits published URLs back to Whop Content Rewards, and tracks views and estimated earnings.

## Notes

- **Domain**: Video clipping & bounty payout automation (`GLOSSARY.md` at repo root).
- **Standing preferences**:
  - GitHub repo: `https://github.com/crimsonbladeknight-ux/AutoClip.git`. **Do not write GitHub Actions workflows (`.github/workflows/`) for this repo.**
  - Local Windows machine, TypeScript-first, SQLite, local disk storage for media.
  - In-house clipping/rendering pipeline (`yt-dlp`, transcription, LLM selection, FFmpeg/Remotion) behind a pluggable generator seam.
  - Auto-fetch supported source URLs with a manual URL/file fallback.
  - Non-duplicate clip generation across versions, runs, and re-makes.
  - Comment-driven revisions/re-makes on Clip Versions.
  - Local web dashboard for approval, revisions, channel routing, and views/earnings tracking.
  - Multi-YouTube-channel support in v1; adapter seams for future bounty sites and upload platforms.
- **Skills every session should consult**: `grilling`, `domain-modeling`, plus ticket-specific skills (`research`, `prototype`, `wizard`).

## Decisions so far

<!-- One line per resolved ticket: [Ticket Title](./issues/NN-slug.md): one-line gist -->

- [01: Whop Content Rewards Integration & Submission Research](./issues/01-whop-content-rewards-integration.md): Avoid Playwright scraping (ToS ban/forfeiture risk); use Content Rewards' official Creator MCP (`mcp.contentrewards.com/mcp`, OAuth PKCE) for `list_my_campaigns`, `create_my_submission` (must submit within 30 min of publish), `list_my_submissions`, and `list_my_payouts`, with human campaign discovery/source-link intake.
- [02: YouTube Multi-Channel Upload, Analytics & Comments API Research](./issues/02-youtube-multi-channel-upload-and-analytics-api.md): Nov 2026 lifted the unverified private-upload lock; use 1 OAuth refresh token per Channel (External-in-production unverified avoids 7-day expiry across accounts), dedicated `videos.insert` (100/day) and `videos.batchGetStats` (10k/day) buckets, and `commentThreads.list` (1 unit/call).
- [03: Local Clipping, Transcription & Rendering Stack Research](./issues/03-clipping-transcription-and-rendering-stack.md): Two-phase `yt-dlp.exe` (audio-only then `--download-sections`), local **`@remotion/whisper-webgpu`** for word-level timestamps (zero API key, avoids deprecated OpenAI `whisper-1`, cloud Deepgram Nova-3 kept as pluggable fallback), and hybrid FFmpeg + Remotion (`@remotion/captions`, typed JSON props) behind a `ClipRenderer` adapter.
- [04: Bounty Intake & Submission Workflow Design](./issues/04-bounty-intake-and-submission-design.md): Sync joined campaigns via Content Rewards MCP (manual + 15m poll + pre-upload `active` check) with manual legacy fallback; LLM-extracted editable rules + manual **Source Asset** attach; `linkedToContentRewards` channel guard; immediate post-upload MCP `create_my_submission` (idempotent retries, urgent manual fallback); Pre-post Review via MP4 export.
- [05: Clip Generation, Deduplication & Comment-Driven Revision Design](./issues/05-clip-generation-deduplication-and-comment-revision-model.md): Two-phase `yt-dlp` + local `@remotion/whisper-webgpu` + Remotion (3 presets: `bold-pop`, `clean-box`, `split-focus`) behind adapters; 3 Clips × 2 Versions default from immutable **Clip Recipes**; >30% span + >0.75 transcript dedup + same-Channel hard-block; operator + YouTube-comment **Revision Comments** drive immediate `v(N+1)` recipe patches or full Re-Makes.
- [06: Clip Version & Revision State Machine Prototype](./issues/06-clip-version-state-machine-prototype.md): Validated pure `AutoClipMachine` reducer (preserved on branch `prototype/clip-state-machine` at `prototype-clip-state-machine.html`) and lifted hardened invariants into `src/domain/clip-state-machine.ts`.
- [07: Approval, Revision & Performance Dashboard UI Prototype](./issues/07-approval-and-revision-ui-prototype.md): Selected **Variant A — Split Studio** (2-up synchronized 9:16 compare, right Revision/Approval drawer, bottom Publications & Earnings strip); multi-variant prototype archived on branch `prototype/dashboard-ui` (`98a234a`).
- [08: YouTube OAuth & Test Channel Provisioning](./issues/08-youtube-oauth-and-channel-setup.md): Provisioned Google Cloud YouTube Data & Analytics APIs + Desktop OAuth client + Gemini API key in `.env` (via `scripts/setup-connections.sh`), and confirmed YouTube Channel(s) linked in Content Rewards.
- [09: Views, Comments & Earnings Tracking Design](./issues/09-views-comments-and-earnings-tracking-design.md): Tiered `videos.batchGetStats` polling (15m/1h/6h/24h, 50 IDs/call, 9k/day cap), on-demand + capped `commentThreads.list`, integer-cents CPM/per-post/pool earnings with 10% fee & budget cap (`src/domain/earnings-and-tracking.ts`), and delta-deduped metric snapshots.
- [10: Infrastructure — Job Queue, Retries, Quota, SQLite Schema & Testing Seams](./issues/10-infrastructure-queue-schema-and-seams.md): SQLite WAL job queue with per-lane concurrency (1 NVENC render, 1 upload/channel, `submit_cr` highest priority), 5 GB disk guard & retention windows, midnight-PT quota ledger (`src/infra/quota-and-jobs.ts`), 12-table DDL + media layout + 7 external adapter seams (`src/infra/schema.ts`).

## Not yet specified

- None — **10/10 Wayfinder tickets resolved**. Ready for v1 implementation; see [`docs/spec-v1.md`](../../docs/spec-v1.md) and [`docs/tickets-v1.md`](../../docs/tickets-v1.md).

## Out of scope

- Multi-user SaaS (multi-tenant auth, user accounts, billing, cloud hosting) — v1 is a single-operator local tool.
- Publishing to TikTok, Instagram Reels, or other non-YouTube platforms — v1 is YouTube Shorts only (kept behind an upload adapter seam).
- Ingesting bounties from sites other than Whop Content Rewards — v1 is Whop Content Rewards only (kept behind a bounty-source adapter seam).
