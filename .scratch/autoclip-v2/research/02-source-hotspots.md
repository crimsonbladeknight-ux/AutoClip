# Research: Source Asset Hotspots — YouTube Heatmap & Comment Timestamps

> **Ticket:** `.scratch/autoclip-v2/issues/02-source-asset-hotspots-research.md`  
> **Scope:** Verify primary-source behavior of `yt-dlp` heatmap extraction, YouTube Data API v3 `commentThreads.list` vs `yt-dlp --write-comments`, and timestamp extraction/clustering rules for AutoClip v2 (Node 22 / local Windows).

---

## Executive Recommendation

Use a **two-source hybrid hotspot pipeline** for YouTube Source Assets:

1. **Most Replayed Heatmap (`yt-dlp`):** Run `yt-dlp --dump-single-json --skip-download --no-warnings <url>` (reusing `YtDlpMediaDownloaderAdapter` / `execFile` in `src/adapters/yt-dlp.ts`, passing `--cookies` if configured). Read `info.heatmap`, `info.chapters`, and `info.duration` in one metadata call without downloading media. Treat `heatmap: null` as a normal fallback case (graceful degradation).
2. **Comment Timestamps (YouTube Data API v3 primary, `yt-dlp` fallback):**
   - **Primary (when `YOUTUBE_API_KEY` is configured):** Call `GET https://youtube.googleapis.com/youtube/v3/commentThreads` with `part=snippet`, `videoId=<id>`, `order=relevance`, `maxResults=100`, `textFormat=plainText` (1–2 pages = 100–200 top comments = **1–2 quota units** out of 10,000/day, zero IP-ban risk, exact `likeCount` and `totalReplyCount`).
   - **Fallback (no API key or `quotaExceeded`):** Use `yt-dlp --dump-single-json --skip-download --write-comments --extractor-args "youtube:comment_sort=top;max_comments=150,150,0,0,1"` (`max-depth=1` skips all reply-thread fetches).
3. **Timestamp Extraction & Clustering:** Extract `HH:MM:SS` / `MM:SS` tokens with strict bounds (`seconds < 60`, `minutes < 60` when hours present, `0 <= ts <= durationSec`), separate **single-moment reaction comments** (1–2 timestamps) from **multi-timestamp chapter/index lists** (≥3 ascending timestamps), weight single-moment mentions by engagement (`log1p(likeCount + 2 * totalReplyCount)`), cluster mentions within a ±10–15s window, and fuse with heatmap peak intervals when `heatmap` is present.

---

## 1. YouTube "Most Replayed" Heatmap via `yt-dlp`

### Exact JSON Schema

In `yt-dlp`, `heatmap` is a standardized top-level metadata field documented in `yt_dlp/extractor/common.py` (lines 398–401) and extracted for YouTube in `yt_dlp/extractor/youtube/_video.py` (`_extract_heatmap`, lines 2455–2463; called at line 4580):

```json
{
  "heatmap": [
    {
      "start_time": 0.0,
      "end_time": 6.12,
      "value": 0.4218
    }
  ]
}
```

| Field | Type | Source in YouTube `initial_data` | Semantics |
|---|---|---|---|
| `start_time` | `number` (`float`) | `startMillis` scaled by `/ 1000` | Bucket start in seconds |
| `end_time` | `number` (`float`) | `(int(startMillis) + int(durationMillis)) / 1000` | Bucket end in seconds |
| `value` | `number` (`float`) | `intensityScoreNormalized` | Normalized replay intensity in `[0.0, 1.0]` |

- **Underlying YouTube path:** `yt-dlp` reads `initial_data` at `frameworkUpdates.entityBatchUpdate.mutations[*]` where `payload.macroMarkersListEntity.markersList.markerType == 'MARKER_TYPE_HEATMAP'` and iterates `markers`.
- **Bucket granularity:** YouTube's standard heatmap contains **100 buckets** spanning the full video duration (verified across `YoutubeIE` test assertions `'heatmap': 'count:100'` in `yt_dlp/extractor/youtube/_video.py`). Bucket width scales linearly with video length (e.g., 6s/bucket on a 10-minute video; 72s/bucket on a 2-hour podcast).
- **Absent value:** `_extract_heatmap` returns `None` (serialized as JSON `null`) whenever `MARKER_TYPE_HEATMAP` is absent from `initial_data` (or if `initial_data` itself was skipped).

### When YouTube Omits the Heatmap

Per YouTube's official Help Center documentation (*Use chapters, mentioned people and places, & seeking features*), YouTube does **not** publish a fixed numeric view threshold, and explicitly states the "Most replayed" graph may not appear when:

1. The channel has any **active strikes**.
2. The content is deemed **potentially inappropriate**.
3. YouTube's systems deem it ineligible for other reasons, explicitly including **"if the video is too new or has too few views"**.

Additionally, live streams (`live_status` in `'is_live'`, `'is_upcoming'`, `'post_live'`) and active premieres lack a replay histogram until processed as VOD with sufficient replay telemetry.

### Does `--skip-download` / `--dump-json` Fetch `heatmap` Without Downloading Media?

**Yes.** Per `yt-dlp` `README.md` (*Verbosity and Simulation Options*):

- `-j, --dump-json` and `-J, --dump-single-json` **imply `--simulate`** ("Quiet, but print JSON information for each video. Simulate unless `--no-simulate` is used"), so no media is downloaded and no files are written to disk.
- `--skip-download` (`--no-download`) skips downloading the video while still writing metadata files if `--write-info-json` is used. Passing `--dump-single-json --skip-download --no-warnings` is explicit and safe.
- **Important caveat on `player_skip`:** Do **not** pass `--extractor-args "youtube:player_skip=initial_data"` or `webpage_skip=initial_data` when fetching heatmaps; `info['heatmap']` is only populated inside `if initial_data:` (`_video.py:4573–4580`).
- **Bonus in the same call:** The exact same JSON payload also returns `duration`, `chapters` (creator or auto chapters), `live_status`, `view_count`, and `comment_count` at zero extra network cost.

**Primary Sources:**
- `yt-dlp` `InfoExtractor` `heatmap` schema docstring: https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/extractor/common.py#L398-L401
- `yt-dlp` YouTube `_extract_heatmap` implementation & caller: https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/extractor/youtube/_video.py#L2455-L2463 and https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/extractor/youtube/_video.py#L4573-L4581
- `yt-dlp` CLI flags (`--dump-json`, `--skip-download`, `player_skip`): https://github.com/yt-dlp/yt-dlp/blob/master/README.md#verbosity-and-simulation-options
- YouTube Help — *Go to the most replayed parts of a video*: https://support.google.com/youtube/answer/12825599?hl=en

---

## 2. Comment Timestamps: YouTube Data API v3 `commentThreads.list` vs `yt-dlp --write-comments`

### YouTube Data API v3 `commentThreads.list`

- **Endpoint:** `GET https://youtube.googleapis.com/youtube/v3/commentThreads`
- **Authentication:** Public video comments (`moderationStatus=published`) require **only an API key** — no OAuth 2.0 flow needed.
- **Quota cost:** **1 unit per request** (including invalid requests). Default project quota is **10,000 units/day** shared across all endpoints except `search.list` (100/day separate bucket) and `videos.insert` (100/day separate bucket), resetting daily at **midnight Pacific Time (PT)**. Each paginated page request costs 1 additional unit.
- **Key query parameters:**
  - `part=snippet` (do **not** request `replies`; `snippet` already includes `totalReplyCount`, avoiding larger payloads).
  - `videoId=<11-char-id>`
  - `order=relevance` (YouTube's "Top comments" ranking; default is `time`). Note: `order=relevance` is incompatible with `searchTerms` and `allThreadsRelatedToChannelId` (combining them returns `400 processingFailure`).
  - `maxResults=100` (valid range: `1`–`100`, default `20`).
  - `textFormat=plainText` (default is `html`).
  - `pageToken=<nextPageToken>` for pagination.
- **Key response fields (on `part=snippet`):**
  - `items[].snippet.totalReplyCount` (`uint32`): exact total reply count to the top-level comment.
  - `items[].snippet.topLevelComment.snippet.likeCount` (`uint32`): exact like count.
  - `items[].snippet.topLevelComment.snippet.textOriginal` (`string`): raw original text as posted/updated (cleanest input for regex timestamp extraction without HTML entities or `<br>` tags).
  - `items[].snippet.topLevelComment.snippet.textDisplay` (`string`): formatted per `textFormat` (`plainText` or `html`).
  - `items[].snippet.topLevelComment.snippet.publishedAt` (`string`, ISO 8601).
- **Pagination behavior & limits:**
  - Paginated via `nextPageToken` → `pageToken`.
  - `pageInfo.totalResults` is the number of items in the **current response**, *not* the total comments on the video; `pageInfo.resultsPerPage` is `maxResults` clamped to `1..100`.
  - There is no documented hard page cap on `commentThreads.list`, but for hotspot discovery, capping at **1–3 pages (100–300 top `order=relevance` comments = 1–3 quota units/video)** captures the overwhelming majority of high-engagement timestamp comments while supporting 3,300–10,000 videos/day on the free default quota.
- **Expected errors to handle gracefully:**
  - `403 commentsDisabled` (comments turned off on video) → return `[]`, do not retry.
  - `403 quotaExceeded` / `403 rateLimitExceeded` → fall back to `yt-dlp` (or exponential backoff for transient rate limit).
  - `404 videoNotFound` → return `[]`.

### `yt-dlp --write-comments`

- **Mechanism:** Scrapes YouTube's undocumented Innertube continuation endpoints (`/youtubei/v1/next`), ~20 comments per continuation request.
- **In-memory JSON output:** `--write-comments` (alias `--get-comments`) populates `info['comments']` in memory (`YoutubeDL.py:312`: *"Extract video comments. This will not be written to disk unless writeinfojson is also given"*). Thus `--dump-single-json --skip-download --write-comments` returns `heatmap` + `comments` on stdout without touching disk.
- **Default sort trap:** `comment_sort` defaults to **`new`**, *not* `top` (`_video.py:2557`). For hotspot discovery, you **must** pass `--extractor-args "youtube:comment_sort=top;max_comments=150,150,0,0,1"`.
  - `max_comments` tuple is `max-comments,max-parents,max-replies,max-replies-per-thread,max-depth` (default `all,all,all,all,all`). Setting `max-depth=1` discards all replies so `yt-dlp` does not issue per-thread reply continuation requests.
- **Field gaps & fidelity (`_extract_comment`, `_video.py:2465–2492`):**
  - Returns `id`, `parent`, `text`, `like_count`, `author`, `author_id`, `author_is_uploader`, `author_is_verified`, `is_favorited`, `is_pinned`, `_time_text`, `timestamp`.
  - **`like_count` is approximate** for large counts (parsed via `parse_count` from `toolbar.likeCountA11y` / abbreviated UI strings).
  - **`timestamp` is estimated** from relative UI strings (`"2 months ago"`).
  - **No `totalReplyCount` field** on parent comments unless replies themselves are fetched (which dramatically increases request count and latency).

### Head-to-Head Comparison

| Dimension | YouTube Data API v3 (`commentThreads.list`) | `yt-dlp --write-comments` |
|---|---|---|
| Quota / Cost | 1 unit / 100 comments (10,000 units/day free) | Zero API quota |
| Auth | API key only (for public videos) | None (optional `--cookies`) |
| Latency (200 comments) | 2 HTTPS requests (~300–600 ms total) | ~10+ sequential Innertube requests (~3–10 s) |
| IP-ban / 429 risk | None (official API with quota) | Moderate–High under batch usage (Innertube rate limits / PO token / UI drift) |
| `likeCount` accuracy | Exact `uint32` | Parsed from UI accessibility string (approximate for `1.2K`, etc.) |
| `totalReplyCount` | Exact `uint32` in `part=snippet` (zero extra calls) | Not populated without fetching reply threads |
| `is_pinned` / `author_is_uploader` | Not exposed directly (uploader check requires comparing `authorChannelId.value === video.channelId`) | Exposed (`is_pinned`, `author_is_uploader`, `is_favorited`) |
| Best role in AutoClip v2 | **Primary** comment hotspot source | **Fallback** when no API key is configured or quota is exhausted |

**Primary Sources:**
- YouTube Data API v3 `commentThreads.list`: https://developers.google.com/youtube/data/reference/rest/v3/commentThreads/list
- YouTube Data API v3 `CommentThread` resource: https://developers.google.com/youtube/data/reference/rest/v3/commentThreads
- YouTube Data API v3 `Comment` resource: https://developers.google.com/youtube/data/reference/rest/v3/comments
- YouTube Data API v3 Quota Cost Table: https://developers.google.com/youtube/data/determine_quota_cost
- YouTube Data API v3 Errors (`commentThreads.list`): https://developers.google.com/youtube/data/reference/rest/v3/errors
- `yt-dlp` YouTube extractor args (`comment_sort`, `max_comments`): https://github.com/yt-dlp/yt-dlp/blob/master/README.md#youtube
- `yt-dlp` `_extract_comment` & `comment_sort` / `max_comments` implementation: https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/extractor/youtube/_video.py#L2465-L2492 and https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/extractor/youtube/_video.py#L2557-L2674
- `yt-dlp` `getcomments` behavior: https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/YoutubeDL.py#L312-L313

---

## 3. Recommended Timestamp Extraction Regex & Clustering Rules

### Extraction Regex

Parse `textOriginal` (YouTube API) or `text` (`yt-dlp`) using a strict boundary-guarded regex that matches `M:SS`, `MM:SS`, `H:MM:SS`, and `HH:MM:SS` while rejecting URLs, decimals, ratios, and invalid clock values:

```ts
// Matches H:MM:SS, HH:MM:SS, M:SS, MM:SS bounded away from digits, colons, dots, and slashes
const TIMESTAMP_RE = /(?<![\d:./])(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)(?![\d:.])/g;
```

**Post-match validation rules (mandatory):**
1. If hours group `h` is present, enforce `minutes < 60` (`0 <= m <= 59`). If `h` is absent, allow `0 <= m <= 59` (or up to `Math.floor(durationSec / 60)` if video < 100 min, e.g., `65:12` is occasionally typed by viewers; otherwise cap at `m < 60` when `durationSec >= 3600` to avoid false positives).
2. Convert to seconds: `sec = (h ?? 0) * 3600 + m * 60 + s`.
3. Range check: require `0 <= sec <= durationSec` (drop out-of-bounds timestamps like `"10:00"` on a 3-minute video or `"24:00"` clock references).
4. Optional range detection: if two timestamps are separated only by `-`, `–`, `—`, or `to` (e.g. `12:30-13:05` or `12:30 - 13:05`), parse as an explicit `[startSec, endSec]` span rather than two unrelated points.
5. Deduplicate identical timestamps repeated within the same comment (keep once per comment).

### Separating Single-Moment Reactions vs Multi-Timestamp Chapter Lists

YouTube's own chapter convention (*Video Chapters*, YouTube Help) defines a chapter list as **≥3 timestamps in ascending order** (usually starting at `00:00` with ≥10s spacing). Community "timestamp hero" comments follow the same pattern (listing every topic in a 1-hour podcast). Treating a 25-timestamp chapter comment with 5,000 likes the same as a single-moment reaction comment with 5,000 likes would falsely inflate every chapter start into a viral hotspot.

**Classification & weighting rules:**

| Comment Class | Detection Heuristic | Weighting / Use |
|---|---|---|
| **Single-moment reaction** | 1–2 distinct timestamps (or 1 explicit `start–end` range) | **Full hotspot signal.** Comment weight: `w = 1 + Math.log1p(likeCount + 2 * totalReplyCount)` (split evenly if 2 distinct timestamps). |
| **Multi-timestamp chapter/index list** | ≥3 distinct timestamps, ≥75% strictly ascending (and often starting ≤15s or one timestamp per line) | **Structural chapter hint only, NOT a viral hotspot.** Downweight per-timestamp hotspot score by `1 / (N * 4)` (or store separately as `communityChapters` with line-adjacent label text) so it never drowns out single-moment peaks. |

### Temporal Clustering & Heatmap Fusion

1. **1D Comment Clustering:** Sort all weighted single-moment mentions by `sec`. Merge mentions within a sliding/agglomerative window of `±W` seconds (recommended `W = 12s`, or `clamp(durationSec * 0.005, 8, 20)`). For each cluster:
   - `centerSec` = weighted median (or weighted mean) of mention timestamps.
   - `commentScore` = `sum(w_i) * (1 + 0.25 * Math.log1p(uniqueCommentCount))` (rewards *independent* commenters pointing at the same moment, not just one high-like comment).
   - Keep top 3 representative quote snippets (trimmed to ~140 chars) for downstream LLM clip-selection context.
2. **Heatmap Peak Extraction (when `heatmap` is non-null):**
   - Identify local maxima where `value >= 0.65` (or top-K buckets above `mean + 1.25 * stddev`) and merge adjacent high buckets into `[start_time, end_time]` peak intervals.
   - Ignore the first 5% of video duration (bucket 0–2) unless corroborated by comments, since YouTube's heatmap often starts elevated at `t = 0`.
3. **Signal Fusion:**
   - Normalize `commentScore` across clusters to `[0, 1]` and fuse with overlapping heatmap `max(value)` (e.g., `0.55 * commentNorm + 0.45 * heatmapPeak` when both exist; `1.0 * availableSignal` when only one exists).
   - Emit a unified `SourceHotspot[]` list (`startSec`, `endSec`, `score`, `sources: ('heatmap' | 'comments')[]`, `sampleComments`) for AutoClip v2's candidate windowing / LLM scoring stage.

**Primary Sources:**
- YouTube Help — *Video Chapters* (timestamp list structure: `00:00` start, ≥3 ascending timestamps, ≥10s minimum chapter length): https://support.google.com/youtube/answer/9884579?hl=en
