# AutoClip v1 — Implementation Ticket Breakdown

Ordered, dependency-aware build plan derived from [`docs/spec-v1.md`](./spec-v1.md).
**Already complete:** `src/domain/clip-state-machine.ts`, `src/domain/earnings-and-tracking.ts`, `src/infra/quota-and-jobs.ts`, `src/infra/schema.ts` (21/21 unit tests passing).

---

## Phase 1 — Persistence, Secrets & Worker Foundation

### T1: SQLite Repository & State Persistence (`src/infra/db.ts`)
- **Depends on:** `src/infra/schema.ts`
- **Build:** Typed repository wrapping `node:sqlite` `DatabaseSync` (`data/autoclip.db`), applying `SCHEMA_DDL` on startup, with CRUD + transactional helpers for Bounties, Source Assets, Channels, Clips, Clip Versions, Revision Comments, Publications, Submissions, Snapshots, Payouts, Jobs, and Quota Ledger.
- **Acceptance:** Unit tests against `:memory:` verify full round-trip persistence, `idx_publications_clip_channel_active` enforcement, and `BEGIN IMMEDIATE` job claiming.

### T2: Local Secrets & OAuth Token Store (`src/infra/secrets.ts`)
- **Depends on:** `.env`
- **Build:** `.env` loader (`YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `GEMINI_API_KEY`) + Windows DPAPI encrypted token store (`data/tokens/<ref>.dpapi`, using PowerShell `ProtectedData` or native wrapper) for per-Channel YouTube refresh tokens and Content Rewards MCP OAuth tokens.
- **Acceptance:** Round-trip encrypt/decrypt test on Windows; never writes plaintext refresh tokens to SQLite or logs.

### T3: Durable Worker Runner & Disk Cleanup Loop (`src/worker/runner.ts`)
- **Depends on:** T1, `src/infra/quota-and-jobs.ts`
- **Build:** In-process worker polling SQLite `jobs`, claiming via `selectNextClaimableJobs`, renewing 15s leases, recovering stale leases on startup, applying `computeRetryDecision` & `api_quota_ledger` midnight-PT checks, and running daily `selectExpiredMediaIds` disk cleanup.
- **Acceptance:** Deterministic test with fake `Clock` + `DiskSpaceProbe` verifies concurrency limits, stale-lease recovery, backoff retries, and 5 GB disk pause.

---

## Phase 2 — External Boundary Adapters (Media & AI)

### T4: Two-Phase `yt-dlp` Media Downloader (`src/adapters/yt-dlp.ts`)
- **Depends on:** `src/infra/schema.ts`
- **Build:** `MediaDownloaderAdapter` spawning `yt-dlp.exe` with `--js-runtimes node` (Phase 1 audio-only `-f "bestaudio/best"`, Phase 2 padded `--download-sections "*MM:SS-MM:SS"` without `--force-keyframes-at-cuts`), plus local file ingest fallback and `ffprobe` duration check.
- **Acceptance:** Unit tests verify command argument construction & error classification; manual smoke test downloads a short public video.

### T5: Local `@remotion/whisper-webgpu` Transcriber (`src/adapters/transcriber-whisper.ts`)
- **Depends on:** T4
- **Build:** `TranscriberAdapter` running `@remotion/whisper-webgpu` locally (FFmpeg 16 kHz mono WAV prep if needed) returning normalized word-level timestamps saved to `media/sources/<id>/transcript.json`.
- **Acceptance:** Smoke test transcribes a 15s audio clip locally with zero network/API keys and produces valid word timestamps.

### T6: Gemini Rule Extraction, Clip Selection & Recipe Patching (`src/adapters/llm-gemini.ts`)
- **Depends on:** T2
- **Build:** `LlmSelectorAdapter` using `GEMINI_API_KEY` with structured JSON output for: (1) extracting Bounty `minSec`/`maxSec`/`requiredHashtags`, (2) selecting 3 non-duplicate candidate Clip spans + hooks from transcript, (3) patching a `ClipRecipe` from operator or YouTube viewer `RevisionComment`s with a *"What changed"* summary.
- **Acceptance:** Schema-validated JSON parsing tests with mocked responses + live smoke check against Gemini API.

### T7: Remotion + NVENC 9:16 Clip Renderer (`src/adapters/renderer-remotion.ts` + `src/remotion/`)
- **Depends on:** T4, T5
- **Build:** `ClipRendererAdapter` + Remotion composition supporting the 3 built-in presets (`bold-pop`, `clean-box`, `split-focus`), tunable accent color, font size, hook banner toggle, and `@remotion/captions` synced word highlights (`hardwareAcceleration: 'if-possible'` NVENC).
- **Acceptance:** Renders a 10s 1080×1920 MP4 locally from a sample `ClipRecipe` JSON.

---

## Phase 3 — External Boundary Adapters (YouTube & Content Rewards)

### T8: YouTube Multi-Channel OAuth, Upload & Stats Adapter (`src/adapters/youtube.ts`)
- **Depends on:** T2, T3
- **Build:**
  - Loopback PKCE OAuth flow (`http://127.0.0.1:4310/auth/youtube/callback`) resolving `channels.list(mine=true)` and storing 1 DPAPI refresh token per **Channel**.
  - `YouTubeUploadAdapter` (`videos.insert` resumable upload, `yt_videos_insert` quota check).
  - `YouTubeStatsAdapter` (`videos.batchGetStats` in 50-ID chunks, `commentThreads.list` capped at 2 pages on-demand / 1k units/day background).
- **Acceptance:** Unit tests for 50-ID batching & quota errors + live smoke test connecting your Channel and uploading an `unlisted` test Short.

### T9: Content Rewards Creator MCP Adapter (`src/adapters/content-rewards-mcp.ts`)
- **Depends on:** T2, T3
- **Build:** `BountySourceAdapter` connecting to `https://mcp.contentrewards.com/mcp` via OAuth 2.0 PKCE + RFC 7591 dynamic client registration (`list_my_campaigns`, `create_my_submission` with `idempotencyKey`, `list_my_submissions`, `list_my_payouts`).
- **Acceptance:** Unit tests for idempotency & 30-min escalation + live smoke test calling `list_my_campaigns` against your signed-in Content Rewards account.

---

## Phase 4 — Pipeline Orchestration & Local API Server

### T10: Pipeline Orchestrator & Offline Integration Suite (`src/app/pipeline.ts`)
- **Depends on:** T1–T9
- **Build:** Wires `clip-state-machine`, `earnings-and-tracking`, `db`, and the worker lanes end-to-end (Bounty sync → Source ingest → 3×2 Clip generation with dedup → Revision/Re-Make loop → Publish → immediate `submit_cr` → tiered stats & payout reconciliation).
- **Acceptance:** Full offline integration test runs the entire lifecycle end-to-end with in-memory fakes for all 7 adapters in < 2 seconds.

### T11: Local HTTP API, Media Streaming & SSE Server (`src/server/index.ts`)
- **Depends on:** T10
- **Build:** Node HTTP server on `127.0.0.1:4310` exposing REST endpoints for Bounties, Source Assets, Clips/Versions, Revision Comments, Channels, Approvals/Exports, Publications/Metrics, OAuth callbacks, Range-request MP4 streaming, and `/api/events` SSE live updates.
- **Acceptance:** API route tests verify all guards (inactive Bounty, same-Channel hard-block, Pre-post Review MP4 download, Range requests).

---

## Phase 5 — Split Studio Web Dashboard (Variant A)

### T12: Split Studio Dashboard UI (`web/`)
- **Depends on:** T11, Ticket 07 (`prototype/dashboard-ui` @ `98a234a`)
- **Build:** Production React + Vite frontend implementing **Variant A — Split Studio**:
  - Left rail: Bounty filter, Attach Source Asset / Generate Clips modal, Clip list.
  - Center stage: Synchronized 2-up 9:16 `<video>` players for side-by-side Clip Version comparison, *What changed* diff chips.
  - Right drawer: Revision Comment thread (operator + YouTube viewer) with timestamp capture from current playhead, **Apply Changes** / **Re-Make Clip**, Channel picker with live guard banners, **Approve & Publish**.
  - Bottom strip: Publications & Performance table (Est. Net Earnings vs Settled Payouts, 30-min CR submission countdowns, one-click *Synthesize YT Comments*).
- **Acceptance:** Verified live in Chromium against the local server with real SSE updates and side-by-side video playback.
