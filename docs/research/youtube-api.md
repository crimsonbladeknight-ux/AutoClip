# YouTube Data API v3 & Analytics API Research (AutoClip v1)

Primary-source research on YouTube Data API v3, YouTube Analytics API, and Google Auth Platform constraints for a personal local multi-channel Shorts upload and performance-tracking tool.

---

## 1. Multi-Channel OAuth for a Personal Local App

### Per-Channel Token Architecture
- **One OAuth token = one YouTube channel.** Standard YouTube Data API (`videos.insert`, `channels.list?mine=true`) and YouTube Analytics API (`reports.query?ids=channel==MINE`) requests act on the single YouTube channel (personal channel or Brand Account) selected during the OAuth consent flow. Multi-channel delegation through a single credential (`onBehalfOfContentOwner` / `onBehalfOfContentOwnerChannel`) is restricted exclusively to **YouTube Content Partners (CMS accounts)**, not standard creator channels ([`videos.insert`](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert), [`videos.list`](https://developers.google.com/youtube/data/reference/rest/v3/videos/list), [`reports.query`](https://developers.google.com/youtube/analytics/reference/reports/query)).
- **Desktop app flow (PKCE + loopback IP).** Local desktop/CLI apps should register an OAuth 2.0 client of type **Desktop app**, open the system browser with PKCE (`S256`) and a loopback redirect URI (`http://127.0.0.1:<port>` or `http://[::1]:<port>`), and exchange the authorization code for an access token and refresh token ([OAuth 2.0 for Desktop Apps](https://developers.google.com/identity/protocols/oauth2/native-app)).
  - Installed/Desktop apps receive a refresh token automatically upon code exchange ([YouTube Data API Authentication](https://developers.google.com/youtube/data/guides/authentication)).
  - **Incremental authorization is not supported** for installed apps; request all required scopes up front ([OAuth 2.0 for Desktop Apps](https://developers.google.com/identity/protocols/oauth2/native-app)).
- **Multi-channel storage pattern.** To manage $N$ channels in AutoClip, run the OAuth flow once per channel (picking the target Google Account and Brand Account/channel on Google's consent screen), call `channels.list(part=snippet&mine=true)` to identify the authorized `channelId`, and store one refresh token per `channelId` in secure local storage.
- **Refresh token limits and standard expiration.**
  - Up to **100 live refresh tokens per Google Account per OAuth 2.0 client ID**; issuing more silently invalidates the oldest token ([Using OAuth 2.0 to Access Google APIs](https://developers.google.com/identity/protocols/oauth2)).
  - A refresh token stops working if unused for **6 months**, if the user revokes access at `myaccount.google.com/permissions`, or if the token limit is exceeded ([Using OAuth 2.0 to Access Google APIs](https://developers.google.com/identity/protocols/oauth2)).

### Google Auth Platform: Personal Mode vs. Testing vs. Production

| Mode / Configuration | Who Can Authorize | Refresh Token Expiry | OAuth Verification Needed? | Warning Screen / Caps |
|---|---|---|---|---|
| **Personal mode** (one-time selection at project creation) | **Only the single Google Account** that created the project (`client_user_mismatch` for any other Google Account) | Standard (no 7-day expiry; expires only if unused 6 months or revoked) | **No** | No unverified app screen; no user cap |
| **External — Testing** | Up to **100 listed test users** (a **Brand Account** can authorize if a listed test user manages it) | **7 days from consent** (for any scope beyond `openid`/`userinfo.email`/`userinfo.profile`) | **No** | Test-user warning screen |
| **External — In production (unverified)** | Any Google Account | Standard (no 7-day expiry) | Required only to remove the warning screen & 100-user cap | **"Unverified app" warning screen** (user can click through); **100-user lifetime cap** |
| **Internal** (Google Workspace Org only) | Members of the same Workspace Organization (`org_internal` otherwise) | Standard (no 7-day expiry) | **No** | No unverified app screen |

Sources: [Manage App Audience](https://support.google.com/cloud/answer/15549945?hl=en), [Get started with the Google Auth Platform](https://support.google.com/cloud/answer/15544987?hl=en), [Using OAuth 2.0 to Access Google APIs](https://developers.google.com/identity/protocols/oauth2).

**Practical takeaway for AutoClip v1:**
- **All channels under one Google Account (via Brand Accounts):** Use **Personal mode** via the [Personal mode onboarding page](https://console.cloud.google.com/auth/overview/personal) — zero verification, zero 7-day expiry, zero warning screens. Note that Personal mode is irreversible per GCP project (cannot be switched to External/Internal later).
- **Channels across multiple distinct Google Accounts:** Use **External** with publishing status set to **In production** (click *Publish app* without submitting for OAuth verification). This avoids the 7-day Testing expiration; you simply click through the "Unverified app" warning once per Google Account/channel, well within the 100-user lifetime cap.

### Required OAuth Scopes for AutoClip v1
- `https://www.googleapis.com/auth/youtube.upload` — upload videos via `videos.insert` ([`videos.insert`](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert)).
- `https://www.googleapis.com/auth/youtube.readonly` — read channel/video stats (`channels.list`, `videos.list`, `videos.batchGetStats`) **and explicitly required** by `youtubeAnalytics.reports.query` ([`reports.query`](https://developers.google.com/youtube/analytics/reference/reports/query)).
- `https://www.googleapis.com/auth/yt-analytics.readonly` — query YouTube Analytics reports ([`reports.query`](https://developers.google.com/youtube/analytics/reference/reports/query)).
- `https://www.googleapis.com/auth/youtube.force-ssl` — required only if reading held-for-review/unlisted comments or writing/moderating comments; public `commentThreads.list` works with an API key alone ([`commentThreads.list`](https://developers.google.com/youtube/data/reference/rest/v3/commentThreads/list)).

---

## 2. Public Shorts Upload Restriction (`videos.insert` Audit Rule)

### Policy Reversed on November 2, 2026
Historically, YouTube enforced a **July 28, 2020** policy locking all videos uploaded via `videos.insert` from unverified API projects created after that date to `private` viewing mode until the project passed a YouTube API Services Compliance Audit.

**That restriction has been lifted.** Effective **November 2, 2026**:
- [YouTube Data API Revision History (Nov 2, 2026)](https://developers.google.com/youtube/data/revision_history): *"Videos uploaded through the `videos.insert` method from unverified API projects are no longer restricted to private viewing mode. This change reverses the policy announced on July 28, 2020..."*
- [Quota and Compliance Audits](https://developers.google.com/youtube/data/guides/quota_and_compliance_audits): *"Videos uploaded with the `videos.insert` method from unverified API projects aren't restricted to private viewing mode, so you don't need an audit to upload `public` or `unlisted` videos within your default quota."*
- [`videos.insert` Reference](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert): Omitted `status.privacyStatus` defaults to `public` (unless creator account settings default to `private`, e.g., creators aged 13–17 per [Upload YouTube Shorts](https://support.google.com/youtube/answer/12779649?hl=en)).

### What This Means for AutoClip v1
- **No YouTube API Compliance Audit is needed** for a personal tool to upload `public`, `unlisted`, or scheduled (`private` + `publishAt`) Shorts within the default quota (100 uploads/day).
- An audit via the [YouTube API Services Audit and Quota Extension Form](https://support.google.com/youtube/contact/yt_api_form) is only required if AutoClip ever needs quota beyond the default limits ([Quota and Compliance Audits](https://developers.google.com/youtube/data/guides/quota_and_compliance_audits)).

---

## 3. Shorts Classification Rules for API Uploads

There is **no dedicated `isShort` parameter** on `videos.insert`. YouTube classifies an uploaded video as a Short automatically from its **aspect ratio and duration**:

- **Duration:** **Up to 3 minutes** (expanded from 60 seconds starting **October 15, 2024** for standard channels, and **December 8, 2025** for Official Artist Channels) ([Understand three-minute YouTube Shorts](https://support.google.com/youtube/answer/15424877?hl=en), [Upload YouTube Shorts](https://support.google.com/youtube/answer/12779649?hl=en), [YouTube Shorts upload tips](https://support.google.com/youtube/answer/12921536?hl=en)).
- **Aspect ratio:** **Square (1:1) or vertical (height $\ge$ width, e.g. 9:16)** ([Understand three-minute YouTube Shorts](https://support.google.com/youtube/answer/15424877?hl=en), [Upload YouTube Shorts](https://support.google.com/youtube/answer/12779649?hl=en)). Wider aspect ratios (e.g., 16:9) are treated as standard long-form videos.
- **Metadata / `#Shorts` hashtag:** Not required for classification; aspect ratio + duration alone determine Short status.
- **Upload file constraints:** Max **256 GiB**, MIME types `video/*` or `application/octet-stream`, uploaded to `POST https://youtube.googleapis.com/upload/youtube/v3/videos` ([`videos.insert`](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert)).

### Important Shorts API & Policy Nuances
- **Copyright block on Shorts > 1 minute:** Any Short **over 1 minute** with an active copyright/Content ID claim (including manual claims) is **blocked globally** on YouTube (unlike Shorts $\le$ 1 minute) ([Understand three-minute YouTube Shorts](https://support.google.com/youtube/answer/15424877?hl=en)).
- **Custom Shorts thumbnails via API:** Supported via `thumbnails.set` as of **November 3, 2026** (max thumbnail size **50 MB** as of Sept 14, 2026), **only after video processing completes** ([Revision History](https://developers.google.com/youtube/data/revision_history), [`thumbnails.set`](https://developers.google.com/youtube/data/reference/rest/v3/thumbnails/set)).
- **AI / Synthetic media & paid placement fields:**
  - `status.containsSyntheticMedia` (added Oct 30, 2024) declares realistic Altered/Synthetic content ([Revision History](https://developers.google.com/youtube/data/revision_history)).
  - `paidProductPlacementDetails.hasPaidProductPlacement` no longer defaults to `false` (as of Nov 16, 2026); set it explicitly to `false` if declaring no paid product placement ([Revision History](https://developers.google.com/youtube/data/revision_history)).

---

## 4. Quota Unit Costs & Daily Limits

### YouTube Data API v3 (Granular Quota Buckets)
YouTube transitioned `videos.insert` from ~1,600 units to ~100 units on **December 4, 2025**, and then introduced **separate granular quota buckets** on **June 1, 2026** ([Revision History](https://developers.google.com/youtube/data/revision_history), [Determine Quota Cost](https://developers.google.com/youtube/data/determine_quota_cost)). Daily quotas reset at **midnight Pacific Time (PT)**, and every request (including invalid requests) costs at least 1 unit ([Determine Quota Cost](https://developers.google.com/youtube/data/determine_quota_cost)).

| Method | Quota Bucket | Default Daily Limit (per project) | Cost per Call | Batch / Pagination Notes |
|---|---|---|---|---|
| `videos.insert` | **Dedicated Video Uploads bucket** | **100 calls/day** (100/min) | **1 unit** | 1 video per call ([`videos.insert`](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert)) |
| `search.list` | **Dedicated Search bucket** | **100 calls/day** | **1 unit** | 1 unit per page ([Determine Quota Cost](https://developers.google.com/youtube/data/determine_quota_cost)) |
| `videos.batchGetStats` | **Dedicated Batch Get Stats bucket** | **10,000 calls/day** (600/min) | **1 unit** | Up to **50 video IDs** per call; added June 3, 2026 ([`videos.batchGetStats`](https://developers.google.com/youtube/data/reference/rest/v3/videos/batchGetStats)) |
| `videos.list` | **Shared default bucket** | **10,000 units/day** (shared) | **1 unit** | Up to **50 video IDs** per call via `id` ([`videos.list`](https://developers.google.com/youtube/data/reference/rest/v3/videos/list)) |
| `commentThreads.list` | **Shared default bucket** | **10,000 units/day** (shared) | **1 unit** | Up to **100 threads** per page (`maxResults=100`); 1 unit per page ([`commentThreads.list`](https://developers.google.com/youtube/data/reference/rest/v3/commentThreads/list)) |
| `channels.list` | **Shared default bucket** | **10,000 units/day** (shared) | **1 unit** | Resolves `mine=true` channel ID ([Determine Quota Cost](https://developers.google.com/youtube/data/determine_quota_cost)) |
| `videos.update` / `thumbnails.set` / `comments.insert` | **Shared default bucket** | **10,000 units/day** (shared) | **50 units** | Per write call ([Determine Quota Cost](https://developers.google.com/youtube/data/determine_quota_cost)) |

### YouTube Analytics API (`youtubeanalytics.googleapis.com`)
- **Separate quota pool:** Tracked independently from YouTube Data API v3 on the [Google Cloud Console Quotas page for `youtubeanalytics.googleapis.com`](https://console.developers.google.com/iam-admin/quotas?service=youtubeanalytics.googleapis.com); does **not** deduct from the Data API's 10,000 units/day bucket ([YouTube Analytics API — Data Model](https://developers.google.com/youtube/analytics/data_model)).
- **Cost:** **1 unit per API request** (`reports.query`) ([YouTube Analytics API — Data Model](https://developers.google.com/youtube/analytics/data_model)).
- **Batching:** `filters=video==id1,id2,...` accepts up to **500 video IDs** per `reports.query` call (except Audience Retention reports `dimensions=elapsedVideoTimeRatio`, which only allow **1 video ID** per call) ([`reports.query`](https://developers.google.com/youtube/analytics/reference/reports/query)).
- **Latency:** Analytics data has **48–72 hours** of processing latency. Google explicitly recommends using Data API `videos.list` (or `videos.batchGetStats`) for near-real-time view, like, and comment counts ([YouTube Analytics API — Data Model](https://developers.google.com/youtube/analytics/data_model)).
- **View-count semantics:** Public `viewCount` on Shorts (since March 31, 2025) and all formats (since Aug 27, 2026) counts from the first frame played and includes TV co-views (since Nov 16, 2026); "Engaged views" remain separate in YouTube Analytics ([Revision History](https://developers.google.com/youtube/data/revision_history)).
