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
- [03: Local Clipping, Transcription & Rendering Stack Research](./issues/03-clipping-transcription-and-rendering-stack.md): Two-phase `yt-dlp.exe` (audio-only then `--download-sections`), Deepgram Nova-3 for word-level timestamps ($200 free credit, avoids deprecated OpenAI `whisper-1`), and hybrid FFmpeg + Remotion (`@remotion/captions`, typed JSON props) behind a `ClipRenderer` adapter.
- [04: Bounty Intake & Submission Workflow Design](./issues/04-bounty-intake-and-submission-design.md): Sync joined campaigns via Content Rewards MCP (manual + 15m poll + pre-upload `active` check) with manual legacy fallback; LLM-extracted editable rules + manual **Source Asset** attach; `linkedToContentRewards` channel guard; immediate post-upload MCP `create_my_submission` (idempotent retries, urgent manual fallback); Pre-post Review via MP4 export.
- [05: Clip Generation, Deduplication & Comment-Driven Revision Design](./issues/05-clip-generation-deduplication-and-comment-revision-model.md): Two-phase `yt-dlp` + Deepgram Nova-3 + Remotion (3 presets: `bold-pop`, `clean-box`, `split-focus`) behind adapters; 3 Clips × 2 Versions default from immutable **Clip Recipes**; >30% span + >0.75 transcript dedup + same-Channel hard-block; operator + YouTube-comment **Revision Comments** drive immediate `v(N+1)` recipe patches or full Re-Makes.
- [06: Clip Version & Revision State Machine Prototype](./issues/06-clip-version-state-machine-prototype.md): Validated pure `AutoClipMachine` reducer (preserved on branch `prototype/clip-state-machine` at `prototype-clip-state-machine.html`): two-layer dedup, immutable version lineage, pre-upload guards, idempotent 30-min CR submission retries, and viewer-comment revision queue.

## Not yet specified

- Local background job queue, concurrency limits, and disk retention/cleanup policy for raw source videos vs rendered Clip Versions.
- Error handling, retry semantics, and API quota budgeting when downloads, renders, or YouTube uploads fail mid-pipeline.
- SQLite schema boundaries and local file directory layout (will sharpen once intake, clip/versioning, and tracking designs settle).
- Testing seams for external boundaries (Whop, YouTube, FFmpeg/yt-dlp, LLM) to carry into `/to-spec`.

## Out of scope

- Multi-user SaaS (multi-tenant auth, user accounts, billing, cloud hosting) — v1 is a single-operator local tool.
- Publishing to TikTok, Instagram Reels, or other non-YouTube platforms — v1 is YouTube Shorts only (kept behind an upload adapter seam).
- Ingesting bounties from sites other than Whop Content Rewards — v1 is Whop Content Rewards only (kept behind a bounty-source adapter seam).
