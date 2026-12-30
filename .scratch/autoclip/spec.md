# AutoClip v1 Specification

Labels: `ready-for-agent`
Status: `ready-for-agent`

## Problem Statement

Running a solo YouTube Shorts clipping operation for Whop Content Rewards **Bounties** is painfully manual and error-prone. An operator has to monitor joined **Bounties**, download long **Source Assets**, transcribe and hunt for viral moments, render vertical Shorts with captions, keep track of which **Clips** were already tried so they don't post duplicates, iterate on hooks or pacing when a cut falls flat, manage OAuth across multiple YouTube **Channels**, submit every published URL back to Content Rewards within the strict **30-minute post-publish window**, and then manually track YouTube views against CPM/per-post rules, 10% platform fees, caps, and Whop settlement rounds.

## Solution

**AutoClip** is a local, single-operator, TypeScript-first Windows web app and background worker that automates the full **Bounty → Source Asset → Clip → Clip Version → Revision Comment → Approval → Publication → Submission → Earnings** lifecycle while keeping the operator in control of creative quality and channel routing.

AutoClip syncs joined **Bounties** from Content Rewards' official Creator MCP, ingests **Source Assets** via two-phase `yt-dlp`, transcribes locally on GPU with `@remotion/whisper-webgpu` (zero API key), uses Gemini to extract editable **Bounty** rules and propose non-duplicate **Clips**, renders multiple **Clip Versions** per **Clip** with Remotion (Windows NVENC), and presents them in the **Split Studio** local web dashboard for side-by-side 9:16 comparison. Operators leave general or timestamped **Revision Comments** to spawn targeted `v(N+1)` edits or full re-makes, approve winners to specific YouTube **Channels** with hard duplicate/status guards, automatically submit published URLs to Content Rewards inside the 30-minute window with idempotent retries, and monitor tiered YouTube view polling, estimated net earnings, and actual Whop payouts in one place.

## User Stories

1. As an operator, I want to sign in to Content Rewards via its official OAuth 2.0 PKCE Creator MCP, so that AutoClip can read my joined **Bounties** and submit **Publications** without ToS-violating browser scraping.
2. As an operator, I want AutoClip to sync my joined **Bounties** on demand and every 15 minutes, so that my local dashboard reflects current campaign status (`active`, `paused`, `archived`, `budget_exhausted`).
3. As an operator, I want AutoClip to parse each **Bounty**'s description with Gemini into editable rules (minimum/maximum clip duration, required hashtags), so that I don't manually transcribe campaign requirements.
4. As an operator, I want to edit extracted **Bounty** rules and optionally enter a remaining campaign budget cap, so that I can correct LLM extraction mistakes and bound earnings estimates.
5. As an operator, I want to manually create a legacy **Bounty** for Whop-hosted campaigns not exposed by Content Rewards MCP, so that older campaigns still fit the same clipping and tracking workflow.
6. As an operator, I want to attach a **Source Asset** to a **Bounty** via a supported URL or local video file, so that AutoClip can ingest raw media whether or not an automated link is available.
7. As an operator, I want AutoClip to download only the audio track first (`yt-dlp` Phase 1) before downloading full video sections, so that transcription and moment selection happen fast without wasting bandwidth or disk space.
8. As an operator, I want AutoClip to transcribe **Source Assets** locally with `@remotion/whisper-webgpu`, so that I get accurate word-level timestamps with zero transcription API fees or external accounts.
9. As an operator, I want AutoClip to select candidate **Clips** from the transcript with Gemini and default to generating **3 distinct Clips × 2 initial Clip Versions** per run (configurable), so that I immediately have varied hooks and visual presets to compare.
10. As an operator, I want AutoClip to automatically reject candidate **Clips** with `> 30%` time-span overlap on the same **Source Asset** or `> 0.75` normalized Unicode transcript similarity within the same **Bounty** (including against previously published and rejected **Clips**), so that I never waste renders or risk spam flags on duplicates.
11. As an operator, I want empty/non-speech clips not to falsely collide in transcript deduplication, so that visual/music moments aren't incorrectly blocked.
12. As an operator, I want the ability to explicitly unlock deduplication for a rejected **Clip**, so that I can deliberately revisit a moment if I change my mind.
13. As an operator, I want AutoClip to fetch only the needed padded video sections (`yt-dlp --download-sections` Phase 2) and render 9:16 vertical Shorts via Remotion with NVENC hardware acceleration, so that local rendering is fast and disk-efficient.
14. As an operator, I want three built-in caption/layout presets (`bold-pop`, `clean-box`, `split-focus`) with tunable accent color, font size, and hook banner toggle stored in an immutable **Clip Recipe**, so that every **Clip Version** is reproducible and easy to tweak.
15. As an operator, I want failed renders to surface an explicit `render_failed` state with a one-click retry, so that transient GPU/renderer hiccups don't force me to restart from scratch.
16. As an operator, I want to compare any two **Clip Versions** of a **Clip** side-by-side in the **Split Studio** 2-up 9:16 player with a synchronized scrub bar, so that I can quickly judge which hook, trim, or caption style performs best.
17. As an operator, I want to see a *"What changed"* summary and **Clip Recipe** diff chips on each revised **Clip Version**, so that I can verify my feedback was applied before re-watching the whole clip.
18. As an operator, I want to leave general or timestamped **Revision Comments** on any **Clip Version** and click **Apply Changes**, so that Gemini patches the **Clip Recipe** and immediately renders `v(N+1)` in the background while keeping all prior versions intact.
19. As an operator, I want to click **Re-Make Clip** with a **Revision Comment**, so that AutoClip produces a fresh cut/hook/preset as `v(N+1)` under the same **Clip** without triggering deduplication blocks.
20. As an operator, I want AutoClip to block **Apply Changes** and **Re-Make Clip** when the parent **Bounty** is paused or inactive, so that I don't burn GPU compute on a campaign I can't submit to.
21. As an operator, I want rejecting a **Clip** to also reject any in-flight `rendering` versions and permanently block them from finishing or uploading, so that discarded ideas never leak into my approval queue or YouTube channels.
22. As an operator, I want to connect multiple YouTube **Channels** via Desktop OAuth (one refresh token per **Channel**, stored encrypted via Windows DPAPI), so that I can route **Publications** across Brand Accounts without 7-day token expiry or plaintext tokens in SQLite.
23. As an operator, I want to mark whether each **Channel** is `linkedToContentRewards` and receive an overridable warning before uploading to an unlinked **Channel**, so that I don't publish a Short that Content Rewards will refuse to credit.
24. As an operator, I want AutoClip to hard-block uploading two **Clip Versions** of the same **Clip** to the same **Channel** (while still allowing a retry if a previous upload failed with `upload_failed`), so that I never double-post to one channel but can recover from network failures.
25. As an operator, I want AutoClip to warn me (with explicit confirmation) when uploading a **Clip**—or a near-duplicate transcript (`> 0.75`) from the same **Source Asset**—to a *different* **Channel**, so that cross-channel posting is always intentional.
26. As an operator, I want AutoClip to verify the **Bounty** is still `active` right before uploading, so that I don't publish to a paused or budget-exhausted campaign.
27. As an operator, I want **Pre-post Review** **Bounties** to branch approval into a clean MP4 draft export instead of a YouTube upload or MCP submission, so that campaigns requiring sponsor pre-approval work smoothly.
28. As an operator, I want AutoClip to immediately submit every newly published YouTube Short URL to Content Rewards via `create_my_submission` with a persisted `idempotencyKey`, so that I consistently beat the 30-minute submission window even across transient `504` timeouts.
29. As an operator, I want `submit_cr` jobs to run at the highest queue priority with aggressive short retries (`5s` to `180s`) and automatically escalate to an urgent `manual_handoff_required` alert if more than 30 minutes elapse, so that I never silently lose eligibility for a published Short.
30. As an operator, I want a one-click **Synthesize YouTube Comments** action on any published **Publication** that pulls top viewer comments (`commentThreads.list`) and generates a new `viewer_comment_revision` **Clip Version** entering `rendering → pending_approval`, so that audience feedback drives follow-up improvements without ever auto-uploading.
31. As an operator, I want AutoClip to poll YouTube view counts in batches of up to 50 video IDs via `videos.batchGetStats` on a tiered cadence (`15m` for 0–48h, `1h` for 2–7d, `6h` for 8–30d, `24h` after 30d or stopped if archived), so that performance numbers stay fresh well inside daily API quota.
32. As an operator, I want daily YouTube API quota budgets enforced in SQLite and reset at midnight Pacific Time (`yt_videos_insert` 95/100, `yt_batch_stats` 9,000/10,000, `yt_shared_data` 9,000/10,000, background `yt_comment_sync` 1,000/day), so that background polling never starves uploads or trips quota errors.
33. As an operator, I want integer-cent estimated earnings calculated per **Publication** and rolled up per **Bounty**—handling CPM rates, `per_post` flat rates, `pool` unknown-share badges, minimum view thresholds, minimum/maximum payout caps, the 10% Content Rewards creator fee, rejected/bot-flagged submission zeroing, and optional remaining-budget caps—so that my revenue numbers are honest and exact.
34. As an operator, I want estimated net earnings displayed alongside actual settled Whop payouts (`list_my_payouts`) and submission review statuses (`list_my_submissions`), so that estimates are never confused with guaranteed money.
35. As an operator, I want delta-deduplicated metric snapshots stored over time (appended only when views change or 24h elapses), so that I can see view velocity and trends without bloating SQLite.
36. As an operator, I want a durable SQLite background job queue with per-lane concurrency caps (`render: 1`, `transcribe: 1`, `upload: 2` with max 1 per **Channel**), stale-lease recovery on restart, a 5 GB free-disk guard, and automatic retention cleanup of old raw videos and unselected renders, so that AutoClip runs reliably on my Windows machine without crashing my GPU or filling my drive.
37. As an operator, I want live job progress, render completion, upload status, and urgent submission alerts streamed to the **Split Studio** dashboard via Server-Sent Events, so that I don't have to refresh the browser to see new **Clip Versions** arrive.

## Implementation Decisions

- **Single-Process Local Architecture:** One Node 22 TypeScript server (`127.0.0.1:4310`) hosts the REST API, Range-request MP4 media streaming, Server-Sent Events (`/api/events`), OAuth loopback callbacks, the built **Split Studio** React frontend, and an in-process durable worker loop backed by SQLite WAL (`node:sqlite`).
- **Domain State Machine (validated via `prototype/clip-state-machine`):** Pure reducer enforcing two-layer generation dedup (`> 30%` span overlap, `> 0.75` Unicode Jaccard transcript similarity), immutable **Clip Version** lineage, rejected-**Clip** locks, paused-**Bounty** guards, explicit `render_failed` / `uploading` / `upload_failed` states, same-**Channel** `uploading`/`published` hard-block, cross-**Channel** warning, Pre-post Review MP4 branching, idempotent 30-min Content Rewards submission escalation, and `viewer_comment_revision` approval gating:
  ```ts
  type ClipVersionStatus =
    | 'rendering' | 'render_failed' | 'pending_approval' | 'approved'
    | 'uploading' | 'upload_failed' | 'published' | 'rejected';
  type PublicationStatus = 'uploading' | 'upload_failed' | 'published' | 'exported_for_draft';
  type SubmissionStatus =
    | 'not_submitted' | 'pending' | 'approved' | 'rejected'
    | 'submission_failed' | 'manual_handoff_required';
  ```
- **Pipeline Stack & Pluggable Adapter Seams:** All external boundaries sit behind typed adapter interfaces bundled into a single `ExternalAdapters` dependency:
  - `BountySourceAdapter` (Content Rewards Creator MCP over Streamable HTTP with OAuth 2.0 PKCE + RFC 7591 dynamic registration; zero browser scraping).
  - `MediaDownloaderAdapter` (two-phase `yt-dlp.exe` with `--js-runtimes node`, plus local file ingest fallback).
  - `TranscriberAdapter` (default: local `@remotion/whisper-webgpu` with zero API key; Deepgram Nova-3 remains a drop-in fallback).
  - `LlmSelectorAdapter` (Google Gemini via `GEMINI_API_KEY` for rule extraction, candidate selection, and recipe patching).
  - `ClipRendererAdapter` (Remotion with `@remotion/captions` and Windows NVENC `hardwareAcceleration: 'if-possible'`; 3 built-in presets: `bold-pop`, `clean-box`, `split-focus`).
  - `YouTubeUploadAdapter` & `YouTubeStatsAdapter` (Desktop OAuth per **Channel** using Google Auth Platform Personal mode or External-in-production; `videos.insert`, `videos.batchGetStats`, `commentThreads.list`, optional daily `reports.query` for `country_rates`).
  - `Clock`, `DiskSpaceProbe`, and `SecretStore` (`.env` for static API keys + Windows DPAPI for per-**Channel** and MCP OAuth tokens; never plaintext in SQLite).
- **SQLite Schema & Durable Job Queue:** 12 normalized tables (`bounties`, `source_assets`, `channels`, `clips`, `clip_versions`, `revision_comments`, `publications`, `submissions`, `publication_metric_snapshots`, `payouts`, `jobs`, `api_quota_ledger`) with WAL mode, foreign keys on, and a partial unique index preventing concurrent/duplicate `uploading`/`published` **Publications** for the same `(clip_id, channel_id)` while allowing retries after `upload_failed`. Worker claims jobs via `BEGIN IMMEDIATE` with 15s heartbeats, stale-lease recovery, error classification (`transient` / `quota_exhausted` / `permanent`), per-lane concurrency (`render: 1`, `transcribe: 1`, `download: 2`, `llm_select: 2`, `upload: 2` max 1/Channel, `submit_cr: 3` highest priority, `poll_stats: 1`, `sync_cr: 1`), midnight-PT quota resets, 5 GB free-disk guard, and retention pruning (raw video 7d post-settlement, published MP4 30d, unselected MP4 7d, draft export 14d).
- **Split Studio Dashboard UI (validated via `prototype/dashboard-ui`):** Light-mode SaaS shell with fixed left sidebar (`Dashboard`, `Split Studio`, `Analytics`, `Bounties`, `Channels`, `Job Queue`), top bar, KPI/chart overview, and **Variant A — Split Studio** workspace (left **Bounty**/**Clip** rail, center 2-up synchronized 9:16 **Clip Version** compare with recipe diff chips, right **Revision Comment** + **Channel** approval drawer, bottom **Publications & Earnings** strip).

## Testing Decisions

- **What makes a good test:** Tests assert observable external behavior (HTTP responses, persisted state transitions, emitted SSE events, rendered UI guards, calculated cent totals, scheduled job claims), never internal private helpers or brittle implementation wiring. All default tests run deterministically offline in seconds with no wall-clock sleeps, network calls, or GPU usage.
- **Testing seams (highest-first):**
  1. **Primary Backend Seam:** Full local app (HTTP API + worker loop + real `:memory:` SQLite) constructed with a single injected `ExternalAdapters` fake bundle, verifying end-to-end flows from Bounty sync through upload, 30-min submission, and earnings reconciliation.
  2. **Pure Domain & Policy Seam:** Direct unit tests on the state-machine reducer, integer-cents earnings/rollup calculator, quota/retry/retention planners, and SQLite DDL constraints.
  3. **UI Integration Seam:** Driving the React dashboard in Chromium against the local server backed by the fake `ExternalAdapters` bundle to verify 2-up comparison, Revision Comment submission, guard banners, and live SSE updates.
  4. **Opt-in Live Smoke Seam:** Manually invoked smoke verification (excluded from default `npm test`) testing real `.env` credentials against Content Rewards MCP, Gemini, local `@remotion/whisper-webgpu`, Remotion NVENC, and an `unlisted` YouTube upload.
- **Prior art in the codebase:** Node 22 native TypeScript test runner (`node --experimental-strip-types --test` with `node:test`, `node:assert/strict`, and `node:sqlite` `:memory:`) already established with 21 passing tests across domain state machine, earnings/tracking, quota/jobs, and SQLite schema suites.

## Out of Scope

- Multi-user SaaS (multi-tenant auth, user accounts, cloud hosting, billing) — v1 is strictly a single-operator local Windows tool.
- Publishing to TikTok, Instagram Reels, X, or Facebook — v1 targets YouTube Shorts only (behind the upload adapter seam).
- Ingesting bounties from platforms other than Whop Content Rewards — v1 targets Content Rewards only (behind the bounty-source adapter seam).
- Automated campaign discovery or joining via browser automation/Playwright (forbidden by Whop/Content Rewards ToS).
- GitHub Actions CI workflows (`.github/workflows/` must not be added to this repository).

## Further Notes

- All 10 Wayfinder decision tickets (`01`–`10`) and primary-source research reports (`whop-content-rewards`, `youtube-api`, `clipping-stack`) are resolved and linked from `.scratch/autoclip/map.md`.
- Both throwaway prototypes are preserved as primary sources out of `main` on branches `prototype/clip-state-machine` (`0978942`) and `prototype/dashboard-ui` (`98a234a`).
- The React frontend scaffold (`web/`) has already been built to match the light-mode SaaS + Split Studio design and proxies `/api` and `/media` to `127.0.0.1:4310`; backend tickets will wire real API/SSE/media endpoints directly into it.
