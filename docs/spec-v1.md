# AutoClip v1 — Build-Ready Technical Specification

> Synthesized from resolved Wayfinder tickets `01`–`10` and `GLOSSARY.md`.
> Target environment: Single-operator local Windows x64 machine, Node 22+, TypeScript-first, SQLite (`node:sqlite` WAL), local disk media.
> Standing rule: **Never create `.github/workflows/` files in this repository.**

---

## 1. Architecture & Process Topology

AutoClip runs as **one local Node 22 TypeScript process** (`npm run dev` / `npm start`) exposing:
1. **Local Web Server (`http://127.0.0.1:4310`)**:
   - Serves the **Split Studio** web UI (Variant A from Ticket 07) and local rendered MP4 files (HTTP Range requests for smooth 9:16 scrubbing).
   - REST API (`/api/...`) + Server-Sent Events (`/api/events`) for live job progress (`rendering`, `uploading`, `pending_approval`, `submission` alerts).
   - Loopback OAuth callback endpoints for YouTube (`http://127.0.0.1:4310/auth/youtube/callback`) and Content Rewards MCP PKCE (`http://127.0.0.1:4310/auth/content-rewards/callback`).
2. **In-Process Durable Worker Loop**:
   - Polls SQLite `jobs` table (`BEGIN IMMEDIATE` atomic lease claim, 15s heartbeat, stale-lease recovery on restart).
   - Enforces per-lane concurrency (`render: 1`, `transcribe: 1`, `download: 2`, `llm_select: 2`, `upload: 2` + max 1/Channel, `submit_cr: 3` highest priority, `poll_stats: 1`, `sync_cr: 1`) and 5 GB free-disk guard (`src/infra/quota-and-jobs.ts`).
3. **Persistence & Local Media**:
   - SQLite WAL database at `data/autoclip.db` (`src/infra/schema.ts`, 12 tables).
   - Local media tree under `media/{sources,versions,exports}/` (gitignored).
   - Secrets: `.env` (`YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `GEMINI_API_KEY`); per-**Channel** YouTube OAuth refresh tokens & Content Rewards OAuth tokens stored via Windows DPAPI (`channels.token_ref`), never plaintext in SQLite.

---

## 2. Core Domain Model & Invariants

All code and UI copy MUST use `GLOSSARY.md` terms (**Bounty**, **Source Asset**, **Channel**, **Clip**, **Clip Recipe**, **Clip Version**, **Revision Comment**, **Publication**, **Submission**).

### Already Implemented & Verified (`npm test` — 21/21 passing)
- **`src/domain/clip-state-machine.ts`**:
  - Two-layer dedup: `> 30%` time-span overlap on same **Source Asset**, `> 0.75` normalized Unicode Jaccard transcript similarity within same **Bounty** (checks active, published, and rejected **Clips** unless `dedupUnlocked`; empty transcripts return `0`).
  - Immutable **Clip Version** lineage: `APPLY_CHANGES` and `REMAKE_CLIP` spawn `v(N+1)` under the same **Clip** (require `bounty.status === 'active'`, clamp `startMs >= 0`).
  - Rejected **Clip** lock: `REJECT_CLIP` rejects `rendering` versions too; rejected **Clips** cannot finish rendering or be uploaded.
  - Pre-upload guards: `bounty.status === 'active'`, `linkedToContentRewards` (overridable), hard-block same-**Channel** `uploading`/`published` duplicate **Clip** (retry allowed after `upload_failed`), cross-**Channel** warning (same **Clip** or `> 0.75` near-duplicate from same **Source Asset**), Pre-post Review branch to MP4 export.
  - 30-min Content Rewards submission: persisted `idempotencyKey`, safe `504` retries, automatic `manual_handoff_required` past 30 min; rejects Pre-post Review drafts and legacy Bounties.
- **`src/domain/earnings-and-tracking.ts`**:
  - Integer-cents calculator (`cpm` with 10% creator fee, `minViews`, `minPayoutCents`, `maxPayoutCents`; `per_post` with 0% fee; `pool` → `null` / `pool_share_unknown`; zeroed on `rejected`/`flagged` **Submission**; optional **Bounty** `remainingBudgetCents` cap).
  - Tiered `videos.batchGetStats` cadence (`15m` 0–48h, `1h` 2–7d, `6h` 8–30d, `24h` >30d or stop if archived), 50-ID batch chunking, delta-deduped metric snapshots.
- **`src/infra/quota-and-jobs.ts`**:
  - Midnight Pacific Time (`America/Los_Angeles`) quota ledger (`yt_videos_insert: 95/100`, `yt_batch_stats: 9000/10000`, `yt_shared_data: 9000/10000`, `yt_comment_sync: 1000/10000`).
  - Error taxonomy (`transient` / `quota_exhausted` / `permanent`), backoff schedules, per-lane/per-channel scheduling, disk retention cleanup (raw sources 7d after settlement, published MP4s 30d, unselected MP4s 7d, draft exports 14d).
- **`src/infra/schema.ts`**:
  - 12-table SQLite DDL (including partial unique index `idx_publications_clip_channel_active`), `mediaPaths()`, and 7 typed external adapter seams.

---

## 3. End-to-End Pipeline Workflows

1. **Bounty Sync & Intake (`BountySourceAdapter` — Content Rewards MCP):**
   - Connect via OAuth 2.0 PKCE + RFC 7591 dynamic client registration (`https://mcp.contentrewards.com/mcp`).
   - Manual refresh + 15-min poll of `list_my_campaigns` + pre-upload `active` check. Manual legacy **Bounty** creation supported (`is_legacy = 1`).
   - Gemini (`LlmSelectorAdapter.extractBountyRules`) parses campaign description into editable `minSec`, `maxSec`, `requiredHashtags`.
   - Operator attaches **Source Asset** (supported URL or local video file).
2. **Generate Clips & Versions (Default: 3 Clips × 2 Versions):**
   - **Download Phase 1 (`MediaDownloaderAdapter`):** `yt-dlp.exe -f "bestaudio/best" --js-runtimes node` → `media/sources/<id>/audio.m4a`.
   - **Transcribe (`TranscriberAdapter`):** Local **`@remotion/whisper-webgpu`** (`transcribe` concurrency = `1`, zero API key) → word-level `transcript.json`.
   - **Select & Dedup (`LlmSelectorAdapter`):** Gemini selects candidate spans + hooks; run `checkGenerationDedup` before creating **Clips** and initial **Clip Recipes** (2 presets per Clip from `bold-pop`, `clean-box`, `split-focus`).
   - **Download Phase 2:** `yt-dlp.exe --download-sections "*MM:SS-MM:SS"` (padded stream copy, no `--force-keyframes-at-cuts`).
   - **Render (`ClipRendererAdapter`):** Remotion (`@remotion/renderer`, `@remotion/captions`, `hardwareAcceleration: 'if-possible'` NVENC, `render` concurrency = `1`) → `media/versions/<clip_id>/<version_id>.mp4`.
3. **Approval & Comment-Driven Revision Loop (Split Studio UI):**
   - Operator compares two **Clip Versions** side-by-side with synchronized scrubbing.
   - Leaves general or timestamped **Revision Comments** → **Apply Changes** (Gemini patches **Clip Recipe** + *"What changed"* summary → immediate `v(N+1)` render) or **Re-Make Clip** (fresh hook/cut/preset → `v(N+1)`).
   - Post-publish: one-click **Synthesize YouTube Comments** (`commentThreads.list`, max 2 pages) creates a `viewer_comment_revision` **Clip Version** entering `rendering` → `pending_approval` (never auto-uploads).
4. **Publish & 30-Min Content Rewards Submission:**
   - Operator picks **Channel** and clicks **Approve & Publish** (or **Approve & Export MP4** for Pre-post Review Bounties).
   - `YouTubeUploadAdapter.uploadShort` uploads vertical 9:16 Short (≤ 3 min; warns if > 60s due to Content ID block risk) using that **Channel**'s refresh token.
   - Immediately enqueues high-priority `submit_cr` job (`create_my_submission` with persisted `idempotency_key`). Retries up to 6× (`5s..180s`); escalates to `manual_handoff_required` banner if > 30 min elapsed.
5. **Tracking & Reconciliation:**
   - `poll_stats` batches up to 50 YouTube IDs per `videos.batchGetStats` call per tiered cadence, updates `publications` latest counters + delta-deduped `publication_metric_snapshots`, recomputes Est. Net Earnings.
   - `sync_cr` polls `list_my_submissions` (every 15m) and `list_my_payouts` (every 1h) to reconcile actual settled payouts alongside estimates.

---

## 4. Split Studio UI Specification (Variant A)

Single-page local web app (React + Vite or lightweight TS frontend served by the local Node server):
- **Top bar:** Active **Bounty** count, connected **Channel** count, YouTube upload quota readout (`X / 95 today`), urgent `manual_handoff_required` alert badge, **Sync Bounties** & **Connect Channel** buttons.
- **Left rail (245px):** **Bounty** filter + **Attach Source Asset / Generate Clips** action + scrollable **Clip** list with status & version count badges.
- **Center stage:** Header with **Bounty** rules + Left/Right **Clip Version** selectors + **2-up 9:16 video players** with synchronized scrubber, *What changed* summary, and **Clip Recipe** diff chips.
- **Right drawer (330px):** Selected **Clip Version**'s **Revision Comment** thread, timestamp + text composer, **Apply Changes → v(N+1)** / **Re-Make Clip** buttons, **Channel** dropdown with live pre-upload guard banner, and **Approve & Publish** button.
- **Bottom strip:** **Publications & Performance** table (Video ID / MP4 draft, **Bounty**, **Channel**, **Submission** status + age, Views, 24h velocity, Est. Net Earnings, Settled Payouts, one-click *Synthesize YT Comments*).

---

## 5. Verification Strategy

- **Unit tests (offline, fast):** Pure domain logic (`clip-state-machine`, `earnings-and-tracking`), scheduler/quota/retention (`quota-and-jobs`), and SQLite repository CRUD + constraints (`node:sqlite` `:memory:`).
- **Integration tests (offline fakes):** Full pipeline run from Bounty sync → download → transcribe → select → render → approve → upload → CR submit → stats poll using in-memory implementations of the 7 adapter interfaces in `src/infra/schema.ts`.
- **Live smoke tests (manual, gated):** Real YouTube unlisted Short upload + `videos.batchGetStats` read + Content Rewards MCP `list_my_campaigns` check using `.env` and linked test Channel.
