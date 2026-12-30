---
id: 02
title: Source Asset Hotspots — YouTube Comment Timestamps & Most-Replayed Heatmap Research
label: wayfinder:research
status: closed
assignee: research-agent
blocked_by: []
---

## Question

What is the most reliable, quota-safe, and ban-safe way in Node 22 / local Windows to extract **Source Hotspot** signals from a YouTube **Source Asset**:

1. **YouTube "Most Replayed" heatmap ("most watched parts"):** Does `yt-dlp --dump-json` reliably return the `heatmap` array (`start_time`, `end_time`, `value`) for standard YouTube videos (and when is it absent, e.g., videos with <10k–50k views or livestreams)?
2. **Comment timestamps ranked by likes & replies:** Compare:
   - **YouTube Data API v3 `commentThreads.list`** (`order=relevance`, `maxResults=100`, quota cost = 1 unit/page, structured `likeCount` + `totalReplyCount`, zero IP-ban risk), vs
   - **`yt-dlp --write-comments`** (zero API quota, slower, potential scraping fragility).
3. What regex/parsing patterns cleanly extract `MM:SS` / `H:MM:SS` timestamps from comments and handle multi-timestamp chapter comments vs single-moment reactions?

## Resolution

Completed primary-source research in [02-source-hotspots.md](../research/02-source-hotspots.md).

**Concrete Recommendation:**
1. **Heatmap (`yt-dlp`):** Run `yt-dlp --dump-single-json --skip-download --no-warnings <url>` (no media downloaded; do not skip `initial_data`) to read `heatmap: Array<{ start_time: number; end_time: number; value: number }> | null` (100 buckets, `value` normalized `[0, 1]`), plus `chapters` and `duration`. Handle `heatmap: null` gracefully (omitted by YouTube on new/low-view videos, active strikes, inappropriate content, and livestreams).
2. **Comment Timestamps (Hybrid):** Use **YouTube Data API v3 `commentThreads.list`** (`part=snippet`, `order=relevance`, `maxResults=100`, `textFormat=plainText`, API key only, **1 quota unit/page** out of 10,000/day, exact `likeCount` + `totalReplyCount` + `textOriginal`) for 1–2 pages (100–200 top comments) as primary. Fall back to `yt-dlp --dump-single-json --skip-download --write-comments --extractor-args "youtube:comment_sort=top;max_comments=150,150,0,0,1"` when no API key is set or quota is exceeded.
3. **Extraction & Clustering:** Parse `textOriginal` with boundary-guarded `(?<![\d:./])(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)(?![\d:.])` bounded to `[0, durationSec]`; classify ≥3 ascending timestamps as structural chapter/index lists (downweighted or stored as `communityChapters`) vs 1–2 timestamps as single-moment reactions weighted by `1 + log1p(likeCount + 2 * totalReplyCount)`, cluster within ±12s, and fuse with heatmap peak intervals (`value >= 0.65`, ignoring uncorroborated `t=0` start bias).
