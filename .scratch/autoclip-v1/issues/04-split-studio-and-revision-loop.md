# 04: Split Studio Side-by-Side Comparison & Comment-Driven Revision Loop

**What to build:** Wire the **Split Studio** (Variant A) workspace to real backend state: synchronized 2-up 9:16 **Clip Version** playback, *What changed* summary and **Clip Recipe** diff chips, general or timestamped **Revision Comments** driving **Apply Changes** (Gemini patches **Clip Recipe** → renders `v(N+1)`) or **Re-Make Clip** (fresh hook/cut/preset → renders `v(N+1)`), paused-**Bounty** compute guard, rejected-**Clip** lock across in-flight `rendering` versions, and live SSE updates as new versions finish rendering.

**Blocked by:** 03: Clip Generation Pipeline & Two-Layer Deduplication (3×2 Versions)

**Status:** done

- [x] Operator can pick any two **Clip Versions** side-by-side in **Split Studio**, scrub both players in sync, and inspect **Clip Recipe** differences and *What changed* summaries.
- [x] Leaving a general or timestamped **Revision Comment** and clicking **Apply Changes** or **Re-Make Clip** spawns `v(N+1)` under the same **Clip** (bypassing dedup, preserving all prior versions, clamping `startMs >= 0`).
- [x] **Apply Changes** and **Re-Make Clip** are blocked when the parent **Bounty** is not `active`.
- [x] Rejecting a **Clip** marks both `pending_approval` and in-flight `rendering` versions as `rejected` and prevents them from finishing or being uploaded.
- [x] Live SSE events update **Split Studio** automatically when `v(N+1)` transitions from `rendering` to `pending_approval` or `render_failed`, verified in Chromium against the local server.
