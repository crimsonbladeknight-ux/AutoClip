# 02: Bounty Sync, Legacy Intake & Source Asset Attachment

**What to build:** Connect AutoClip to Content Rewards' official Creator MCP (`https://mcp.contentrewards.com/mcp`) via OAuth 2.0 PKCE + RFC 7591 dynamic client registration, sync joined **Bounties** on demand and every 15 minutes (`list_my_campaigns`), extract editable rules (`minSec`, `maxSec`, `requiredHashtags`) with Gemini, support manual legacy **Bounty** creation and optional remaining-budget caps, and let the operator attach a **Source Asset** (URL or local video file) to any **Bounty** in the **Bounties** UI.

**Blocked by:** 01: Local App Spine, SQLite Persistence & Live Dashboard Connection

**Status:** done

- [x] Operator can sign in to Content Rewards via loopback OAuth PKCE and store the token encrypted via DPAPI.
- [x] Clicking **Sync Bounties** (and the 15-minute background `sync_cr` job) upserts joined **Bounties** (`active`, `paused`, `archived`, `budget_exhausted`) without wiping operator-edited rules or budget overrides.
- [x] Gemini parses each **Bounty** description into editable duration bounds and required hashtags; operator edits persist cleanly.
- [x] Operator can create a manual legacy **Bounty** (`isLegacy = true`) and attach a **Source Asset** via URL or local file path from the dashboard.
- [x] Verified end-to-end through the HTTP API + fake `BountySourceAdapter` & `LlmSelectorAdapter` tests.
