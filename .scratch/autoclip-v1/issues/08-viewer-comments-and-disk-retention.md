# 08: Viewer-Comment Synthesis & Automated Disk Retention Cleanup

**What to build:** Add the one-click **Synthesize YouTube Comments** flow on published **Publications** (`commentThreads.list`, capped at 2 pages on-demand / 1,000 units/day optional background sync within the shared 9,000/day YouTube bucket) that feeds viewer feedback into Gemini to spawn a `viewer_comment_revision` **Clip Version** entering `rendering → pending_approval` (never auto-uploading), plus the scheduled disk retention cleaner (raw video 7d post-settlement, published MP4s 30d, unselected MP4s 7d, draft exports 14d) with live visibility and manual cleanup trigger in the **Job Queue** view.

**Blocked by:** 04: Split Studio Side-by-Side Comparison & Comment-Driven Revision Loop, 05: Multi-Channel YouTube OAuth, Pre-Upload Guards & Shorts Publishing

**Status:** done

- [x] Clicking **Synthesize YouTube Comments** on a published **Publication** fetches top viewer comments via `commentThreads.list`, enforces the midnight-PT shared/comment quota cap, and creates a `viewer_comment_revision` **Clip Version** that renders and awaits human approval (never auto-uploads).
- [x] Rejects comment synthesis on non-published or draft **Publications** (`youtubeVideoId = null`).
- [x] Scheduled disk retention cleanup prunes expired local media files according to retention windows while preserving immutable **Clip Recipes** and transcripts in SQLite/disk.
- [x] **Job Queue** view shows live lane concurrency, quota consumption (`X / 95 uploads`, `X / 9,000 stats`), free disk headroom, and one-click retention cleanup.
- [x] Verified with offline integration tests using fake `YouTubeStatsAdapter`, `Clock`, and temporary media directories.
