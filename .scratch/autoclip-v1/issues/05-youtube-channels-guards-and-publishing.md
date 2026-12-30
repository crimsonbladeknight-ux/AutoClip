# 05: Multi-Channel YouTube OAuth, Pre-Upload Guards & Shorts Publishing

**What to build:** Enable connecting multiple YouTube Brand **Channels** via Desktop OAuth loopback (`channels.list(mine=true)`, 1 DPAPI-encrypted refresh token per **Channel**), managing `linkedToContentRewards` per **Channel**, enforcing every pre-upload guard in both the API and **Split Studio** UI, and publishing approved **Clip Versions** as YouTube Shorts via `videos.insert` within the 95/day quota cap (with Pre-post Review **Bounties** branching to MP4 draft export).

**Blocked by:** 01: Local App Spine, SQLite Persistence & Live Dashboard Connection

**Status:** resolved

- [ ] Operator can connect multiple YouTube **Channels** in the **Channels** view, see connection health, and toggle `linkedToContentRewards`.
- [ ] Pre-upload checks enforce: **Bounty** `active` status (hard-block), unlinked **Channel** warning (overridable), same-**Channel** `uploading`/`published` duplicate **Clip** hard-block (retry allowed after `upload_failed`), and cross-**Channel** warning (same **Clip** or `> 0.75` near-duplicate from same **Source Asset**, explicit confirm).
- [ ] Pre-post Review **Bounties** branch approval into an MP4 draft download (`exported_for_draft`) without calling YouTube `videos.insert`.
- [ ] Uploads respect `upload` lane concurrency (2 global, max 1 per **Channel**) and the midnight-PT `yt_videos_insert` (95/100) quota cap, parking on `quota_exhausted` without burning retry attempts.
- [ ] Verified end-to-end via HTTP API + fake `YouTubeUploadAdapter` tests and UI guard banner checks.
