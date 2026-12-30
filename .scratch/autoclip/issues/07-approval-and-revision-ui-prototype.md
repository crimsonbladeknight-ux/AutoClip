# 07: Approval, Revision & Performance Dashboard UI Prototype

Type: prototype
Status: resolved
Blocked by: 05

## Question

What should the local web dashboard look like for:
1. Side-by-side playback and comparison of **Clip Versions** for a **Bounty**
2. Leaving **Revision Comments** (general or timestamped) and triggering targeted changes vs a full re-make
3. Selecting the target **Channel** and approving a **Clip Version** for upload
4. Viewing **Publication** performance (views, submission status, estimated earnings per video and per **Bounty**)

Build a throwaway multi-variant UI prototype (`UI.md`) to pick the layout and review workflow before writing the spec.

## Answer

Operator selected **Variant A — Split Studio (2-Up Compare)** for v1 (throwaway multi-variant prototype archived on branch `prototype/dashboard-ui` at `prototype-dashboard-ui.html`, commit `98a234a`, removed from `main`).

Locked dashboard layout for v1 (`docs/spec-v1.md`):
- **Left rail:** **Bounty** filter dropdown + **Clip** list with version count and status badges.
- **Center stage:** **2-up synchronized 9:16 Clip Version player** (any two versions side-by-side, e.g. `v1` vs `v2`, shared scrub bar, inline *What changed* summary and **Clip Recipe** diff chips).
- **Right drawer:** Active **Clip Version** **Revision Comment** thread (operator + YouTube viewer comments, optional timestamp), **Apply Changes → v(N+1)** and **Re-Make Clip** triggers, **Channel** selector with live pre-upload guards (`linkedToContentRewards`, same-**Channel** hard-block, cross-**Channel** warning, Pre-post Review MP4 branch), and **Approve & Publish** action.
- **Bottom strip:** **Publications & Estimated Earnings** table (YouTube ID/draft status, **Submission** badge + age, live views, Est. Net Earnings vs Settled Payouts).
