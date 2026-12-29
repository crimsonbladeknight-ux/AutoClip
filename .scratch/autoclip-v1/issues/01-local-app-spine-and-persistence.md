# 01: Local App Spine, SQLite Persistence & Live Dashboard Connection

**What to build:** Stand up the bootable local AutoClip server (`127.0.0.1:4310`), SQLite WAL persistence layer, single `ExternalAdapters` dependency-injection seam, Windows DPAPI secret store, durable background worker loop (atomic `BEGIN IMMEDIATE` lease claiming, 15s heartbeat, stale-lease recovery on restart, 5 GB free-disk guard), Server-Sent Events (`/api/events`), and live connection from the `web/` dashboard so the app boots, persists real state, and streams live status end-to-end.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Starting the local server initializes the 12-table SQLite WAL database with foreign keys enabled and enforces active `(clip_id, channel_id)` uniqueness while allowing `upload_failed` retries.
- [x] Static API keys load from `.env`; OAuth refresh tokens round-trip through Windows DPAPI encryption without ever being written to SQLite in plaintext.
- [x] Worker claims queued jobs atomically in priority order (`submit_cr` highest), respects per-lane concurrency limits (`render: 1`, `transcribe: 1`, `upload: 2` max 1/Channel), recovers expired leases on restart, and pauses `download`/`render` lanes below 5 GB free disk.
- [x] Connected `web/` dashboard loads live state from `/api` and receives real-time job/status updates over `/api/events` SSE.
- [x] App-level integration tests run offline against `:memory:` SQLite and fake `ExternalAdapters` in seconds.
