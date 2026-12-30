# 10: Infrastructure — Job Queue, Retries, Quota, SQLite Schema & Testing Seams

Type: architecture
Status: resolved
Blocked by: 04, 05, 06, 09

## Question

Lock the four remaining infrastructure decisions from `map.md` (**Not yet specified**) before `/to-spec` → `/to-tickets`:
1. Local background job queue, concurrency limits, and disk retention/cleanup policy.
2. Pipeline-wide error handling, retry semantics, and API quota budgeting.
3. SQLite schema boundaries and local file directory layout.
4. Testing seams for external boundaries.

## Answer

### 1. Local Background Job Queue, Concurrency & Disk Retention
- **Queue:** SQLite-backed durable `jobs` table (WAL mode, `BEGIN IMMEDIATE` atomic lease claiming, 15s heartbeat, automatic stale-lease recovery on worker restart). No external broker required.
- **Per-lane concurrency limits (single Windows workstation, 1 NVENC GPU):**
  - `render`: **1** (avoids NVENC session contention / GPU OOM)
  - `download`: **2**
  - `transcribe`: **1** (local GPU `@remotion/whisper-webgpu`, avoids VRAM contention)
  - `llm_select`: **2**
  - `upload`: **2** global, max **1** per `channel_id`
  - `submit_cr`: **3** (highest priority to beat the 30-minute post-publish window)
  - `poll_stats` / `sync_cr`: **1** each
- **Disk retention & cleanup (`src/infra/quota-and-jobs.ts`):**
  - Raw **Source Assets** (`media/sources/<id>/`): keep while parent **Bounty** is `active`/`paused`; prune raw video **7 days** after all **Clips** settle or **Bounty** is `archived` (keep audio + `transcript.json` for 30 days).
  - Rendered **Clip Versions** (`media/versions/<clip_id>/<version_id>.mp4`): retain `published` MP4s for **30 days** (Content Rewards tracking window), unselected/rejected MP4s for **7 days** after resolution; immutable **Clip Recipe** stays in SQLite permanently.
  - Pre-post Review exports (`media/exports/`): retain **14 days**.
  - **Disk guard:** Pause `download`/`render` claims when free space < **5 GB**.

### 2. Error Handling, Retry Semantics & Quota Budgeting
- **Error taxonomy:**
  - `transient` (429/5xx, socket reset, `SQLITE_BUSY`) → exponential backoff (`baseMs * 2^attempt`).
  - `quota_exhausted` → park bucket until **next midnight Pacific Time (PT)**; do not consume retry attempts.
  - `permanent` (400/401/403 auth/policy, inactive **Bounty**, >30-min CR window expired) → immediate terminal failure or `manual_handoff_required`.
- **Retry budgets:**
  - `submit_cr`: 6 attempts (`5s, 15s, 30s, 60s, 120s, 180s`) with persisted `idempotency_key`; escalate to `manual_handoff_required` if >30 min since publish.
  - `upload`: 3 attempts (`30s, 2m, 5m`); `upload_failed` permits same-**Channel** retry.
  - `download` / `transcribe` / `llm_select` / `render`: 3 attempts (`10s, 30s, 2m`).
- **Quota ledger (`api_quota_ledger`, keyed by `bucket` + `pt_date` in `America/Los_Angeles`):**
  - `yt_videos_insert`: **95 / 100** uploads/day
  - `yt_batch_stats`: **9,000 / 10,000** calls/day
  - `yt_shared_data`: **9,000 / 10,000** units/day (`yt_comment_sync` sub-cap **1,000/day**)

### 3. SQLite Schema & Local Media Layout
- **Database:** `data/autoclip.db` (`PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, `PRAGMA busy_timeout = 5000`).
- **12 tables (`src/infra/schema.ts`):** `bounties`, `source_assets`, `channels`, `clips`, `clip_versions`, `revision_comments`, `publications`, `submissions`, `publication_metric_snapshots`, `payouts`, `jobs`, `api_quota_ledger`.
- **Secrets:** API keys stay in `.env`; per-**Channel** OAuth refresh tokens stored via Windows DPAPI / OS credential store referenced by `channels.token_ref` (never plaintext in SQLite).
- **Directory layout (gitignored):** `data/autoclip.db`, `media/sources/<source_asset_id>/{audio.m4a,transcript.json,sections/}`, `media/versions/<clip_id>/<version_id>.mp4`, `media/exports/<publication_id>.mp4`.

### 4. External Boundary Testing Seams
Defined as TypeScript interfaces in `src/infra/schema.ts` so every pipeline stage runs offline against deterministic fakes:
- `BountySourceAdapter` (Whop Content Rewards MCP)
- `MediaDownloaderAdapter` (`yt-dlp`)
- `TranscriberAdapter` (`@remotion/whisper-webgpu` local GPU; Deepgram Nova-3 optional fallback)
- `LlmSelectorAdapter` (Gemini)
- `ClipRendererAdapter` (Remotion + FFmpeg NVENC)
- `YouTubeUploadAdapter` (`videos.insert`, `thumbnails.set`)
- `YouTubeStatsAdapter` (`videos.batchGetStats`, `commentThreads.list`, `reports.query`)
- `Clock` & `DiskSpaceProbe`
