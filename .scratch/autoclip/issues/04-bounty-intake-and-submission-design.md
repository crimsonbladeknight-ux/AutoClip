# 04: Bounty Intake & Submission Workflow Design

Type: grilling
Status: resolved
Blocked by: 01

## Question

Given the findings from [01: Whop Content Rewards Integration & Submission Research](./01-whop-content-rewards-integration.md), how should AutoClip:
1. Discover, filter, and refresh **Bounties** from Whop Content Rewards (polling cadence, eligibility filters, stopping work when a bounty's budget is exhausted)?
2. Acquire source media (auto-fetch supported URLs vs manual URL/file fallback) and store campaign rules/constraints so clip generation respects them?
3. Submit a **Publication**'s YouTube URL back to Whop Content Rewards (fully automated vs one-click pre-filled / assisted handoff) and track approval/rejection status?

## Answer

1. **Bounty Discovery & Sync:**
   - Primary intake via Content Rewards official Creator MCP (`https://mcp.contentrewards.com/mcp`, OAuth 2.0 PKCE + RFC 7591 dynamic client registration) calling `list_my_campaigns` to sync joined `active`/`paused` campaigns. Single-flight refresh-token locking required (Content Rewards refresh tokens are single-use).
   - Manual "Add Bounty" form supported as fallback for legacy Whop-hosted campaigns closed to the API.
   - Sync cadence: manual "Sync Now" button + automatic 15-minute background poll while the app is running + mandatory pre-upload `active` status check right before uploading a **Clip Version** to YouTube.
2. **Source Media & Rules Intake:**
   - Auto-extract candidate URLs from synced `description` text into **Source Assets**, plus a manual "Add Source Asset (URL or local file)" input per **Bounty** (since `list_campaign_resources` is org-only).
   - Run an LLM extraction pass on sync to parse free-text `description` into structured, operator-editable **Bounty** rules (required hashtags/description text, duration bounds, hook/content constraints) that feed clip generation and upload metadata.
3. **Lifecycle Halting:**
   - Automatically pause clip generation and block new uploads whenever a synced **Bounty** leaves `active` status (`paused` or missing from `list_my_campaigns`), plus a manual pause/archive toggle for operator-spotted budget exhaustion.
4. **Submission & Channel Guard:**
   - Track `linkedToContentRewards` per **Channel** and block (with manual override) uploading a Content Rewards **Bounty** to an unlinked **Channel**.
   - Immediately after YouTube upload completes, auto-submit the published URL via MCP `create_my_submission` using a persisted `idempotency_key` (with automatic idempotent retries on `503`/`504`) to meet the 30-minute post-publish window.
   - Fall back to an urgent manual-submit alert + handoff link if MCP submission fails or the **Bounty** is legacy Whop-hosted.
   - Automate post-publish submission for `cpm`, `per_post`, and `pool` campaigns; handle **Pre-post Review (Draft)** campaigns via approved MP4 export + manual handoff.
   - Poll `list_my_submissions` on the same 15-minute cadence (and on demand) to update **Submission** status (`pending`, `approved`, `rejected`), `flagged`, and `review_comment`.
5. **Glossary Updates:** Added **Source Asset** and **Submission** to `GLOSSARY.md`.
