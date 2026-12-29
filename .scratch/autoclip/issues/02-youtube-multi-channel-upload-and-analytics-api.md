# 02: YouTube Multi-Channel Upload, Analytics & Comments API Research

Type: research
Status: resolved
Blocked by: None

## Question

What are the exact **YouTube Data API v3** and **YouTube Analytics API** constraints for AutoClip v1?

Investigate primary Google/YouTube API documentation for:
1. **Multi-channel OAuth**: How a single local personal app authenticates and stores refresh tokens for multiple YouTube **Channels**, and how Google OAuth "Testing" mode (7-day refresh token expiry vs "Production" / verified app) affects a personal local tool.
2. **Public Shorts upload restriction**: Google's audit rule where unverified apps using `videos.insert` have uploaded videos locked to `private` — what exact verification or workaround applies for a personal tool?
3. **Shorts requirements**: How YouTube classifies an API-uploaded video as a Short (aspect ratio, duration, metadata).
4. **Quota costs**: Daily quota (10,000 units/day default) vs exact unit costs for `videos.insert` (upload), `videos.list` (views), `commentThreads.list` (viewer comments), and YouTube Analytics queries.

## Answer

Full cited report: [docs/research/youtube-api.md](../../docs/research/youtube-api.md)

1. **Multi-channel OAuth & Testing vs Production / Personal Mode**:
   - Standard creator OAuth binds **one refresh token per YouTube channel** (single-token multi-channel `onBehalfOfContentOwner` is CMS Content Partner-only). Use a **Desktop app** OAuth client (PKCE + loopback IP `http://127.0.0.1:<port>`), run consent once per channel, resolve `channelId` via `channels.list(mine=true)`, and store one refresh token per channel (limit: 100 refresh tokens per Google Account per client ID; expire after 6 months unused).
   - **External — Testing** mode expires YouTube refresh tokens after **7 days** (unusable for unattended automation).
   - **Recommended**: If all channels are Brand Accounts under **one Google Account**, create a Google Auth Platform **Personal mode** project (no verification, no 7-day expiry, no warning screen; irreversible one-time choice). If channels span **multiple Google Accounts**, set an **External** project to **In production** (unverified): no 7-day expiry, click through the "Unverified app" warning once per account (100-user lifetime cap).
2. **Public Shorts Upload Restriction (`videos.insert` Audit Rule)**:
   - **Lifted on November 2, 2026.** YouTube reversed the July 28, 2020 policy: `videos.insert` uploads from unverified API projects are **no longer locked to `private`**, and no YouTube API Compliance Audit is required to publish `public` or `unlisted` videos within the default quota.
3. **Shorts Classification Rules**:
   - No dedicated `isShort` API parameter; YouTube classifies automatically from **aspect ratio** (**square 1:1 or vertical, height $\ge$ width**) and **duration** (**up to 3 minutes**, expanded Oct 15, 2024 for standard channels / Dec 8, 2025 for Official Artist Channels). `#Shorts` hashtag is not required.
   - Caveats: Shorts **> 1 minute** with any active Content ID/copyright claim are **blocked globally**. Custom Shorts thumbnails via `thumbnails.set` are supported (since Nov 3, 2026, up to 50 MB) only **after** video processing completes.
4. **Exact Quota Unit Costs (Granular Buckets since June 1, 2026; reset midnight PT)**:
   - `videos.insert`: **dedicated bucket**, **1 unit/call**, default **100 uploads/day** (100/min) — no longer 1,600 units out of 10,000.
   - `videos.batchGetStats` (added June 3, 2026): **dedicated bucket**, **1 unit/call**, default **10,000 calls/day** (up to 50 video IDs/call).
   - `videos.list`: **1 unit/call** (up to 50 video IDs/call) from the **10,000 units/day** shared bucket.
   - `commentThreads.list`: **1 unit/call** (up to 100 threads/page) from the **10,000 units/day** shared bucket (public comments work with an API key; held-for-review/unlisted need `youtube.force-ssl`).
   - **YouTube Analytics API** (`reports.query`): **separate API & quota pool** (`youtubeanalytics.googleapis.com`), **1 unit/request**, supports up to 500 video IDs per `video` filter (1 video ID for audience retention), requires `yt-analytics.readonly` + `youtube.readonly`, and has **48–72h data latency**.
