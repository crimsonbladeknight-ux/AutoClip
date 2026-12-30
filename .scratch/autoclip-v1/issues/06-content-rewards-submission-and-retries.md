# 06: 30-Minute Content Rewards Submission & Idempotent Retry Loop

**What to build:** Automatically enqueue a highest-priority `submit_cr` job the instant a **Publication** finishes uploading to YouTube, call Content Rewards MCP `create_my_submission` with a persisted `idempotencyKey`, retry transient errors (`504`/network) aggressively (`5s`–`180s`), escalate to an urgent `manual_handoff_required` alert in the dashboard if more than 30 minutes elapse since publish, reject submission attempts for Pre-post Review drafts or legacy **Bounties**, and sync submission review statuses (`pending`, `approved`, `rejected`, `flagged`, `reviewComment`) every 15 minutes via `list_my_submissions`.

**Blocked by:** 02: Bounty Sync, Legacy Intake & Source Asset Attachment, 05: Multi-Channel YouTube OAuth, Pre-Upload Guards & Shorts Publishing

**Status:** resolved

- [ ] Every non-legacy, non-draft YouTube **Publication** immediately enqueues `submit_cr` ahead of all other lanes with a unique, persisted `idempotencyKey` reused across retries.
- [ ] Transient `504`/network failures retry up to 6 times on the `5s..180s` schedule; any failure past 30 minutes since publish escalates to `manual_handoff_required` with an urgent dashboard alert and copyable YouTube URL.
- [ ] Attempting MCP submission on a Pre-post Review MP4 draft (`youtubeVideoId = null`) or legacy **Bounty** is blocked cleanly.
- [ ] 15-minute `list_my_submissions` sync updates **Submission** status, flags, review comments, and tracking window end time in SQLite and pushes live SSE updates.
- [ ] Verified deterministically with fake `Clock` and `BountySourceAdapter` simulating `504` retries and >30-min escalation.
