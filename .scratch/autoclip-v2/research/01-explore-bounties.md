# Research Report 01: Content Rewards Discovery API & MCP ("Explore Latest" Bounties)

**Date:** 2026-12-29  
**Ticket:** `.scratch/autoclip-v2/issues/01-explore-bounties-source-research.md`  
**Status:** Resolved against primary sources

---

## Executive Summary

1. **No official MCP or REST API exists to browse unjoined public Content Rewards campaigns or join them programmatically.**
   - The official Content Rewards MCP server is hosted at `https://mcp.contentrewards.com/mcp` (the ticket's `https://contentrewards.com/api/mcp` returns HTTP `404`). Its full schema (`44` tools, API version `2026-10-01`, stability `alpha`) contains **no** `discover_campaigns`, `search_campaigns`, or `join_campaign` tools.
   - Creator OAuth sign-ins can only list campaigns they have **already joined or been invited to** via `list_my_campaigns`.
   - The Content Rewards REST API (`https://api.contentrewards.com/v1`) accepts **only** organization/brand-account API keys (not creator OAuth tokens) and is strictly scoped to that organization's own campaigns.
2. **Whop's Bounties API (`api.whop.com/api/v1/bounties`) is a different product from a different company.**
   - **Content Rewards Inc.** is an independent Delaware corporation that uses Whop Inc. solely for payout/withdrawal processing and its legacy host. Whop's `GET /api/v1/bounties` (`bnty_` IDs) is Whop's separate escrowed-task product, not the Content Rewards (`cmp_`) clipping/UGC marketplace.
3. **First-party public Markdown discovery pages exist (`contentrewards.com/c/discover/*.md` and `/c/campaigns/<uuid>.md`) and are explicitly permitted by `robots.txt`.**
   - Content Rewards publishes clean, unauthenticated first-party Markdown alternates for its Discover hubs and individual public campaign pages. However, these are web pages (not a versioned API contract) and do not support programmatic joining.
4. **Recommended Architecture for AutoClip:**
   - **Join flow:** Always deep-link to Content Rewards (`https://contentrewards.com/c/campaigns/<uuid>` or `https://contentrewards.com/c/discover/youtube`) so the creator reviews the authoritative brief and joins natively, then **auto-sync** via `list_my_campaigns` when returning to AutoClip.
   - **Explore Latest tab:** Optionally populate read-only preview cards from the first-party, `robots.txt`-allowed `.md` Discover feeds (heavily cached, polite rate-limiting, graceful fallback to a "Browse on Content Rewards ↗" CTA if the page format changes). Never scrape `/api/` endpoints or automate joining with cookies/headless browsers.

---

## 1. Corporate & API Boundary: Content Rewards Inc. vs. Whop Inc.

Before evaluating endpoints, primary sources clarify a common misconception:

- **Content Rewards** (`contentrewards.com`) is operated by **Content Rewards Inc.** (a Delaware corporation independent of Whop Inc.). Whop acts as a third-party payment processor for withdrawals/KYC and hosted Content Rewards' earlier legacy experience ([Content Rewards Creator Terms of Service, Section 3 & Section 16](https://contentrewards.com/terms)).
- **Whop's Developer API** (`https://api.whop.com/api/v1/bounties`) documents a **separate** Whop Inc. product called **Whop Bounties** (`bnty_` IDs, fixed winner slots, escrowed task pools, proof livestreams, and `data_capture` specs) ([Whop Bounties Overview](https://docs.whop.com/developer/bounties/overview.md); [Whop Bounties API Reference](https://docs.whop.com/api-reference/bounties/bounty.md); [List Bounties](https://docs.whop.com/api-reference/bounties/list-bounties.md)).
- Therefore, Whop's `GET /api/v1/bounties` cannot be used to discover or join Content Rewards (`cmp_`) clipping/UGC campaigns. (If AutoClip ever supports Whop native Bounties, it would require a distinct `BountySourceAdapter`.)

---

## 2. Official Content Rewards MCP Server Capabilities

### Endpoint Verification

- `https://contentrewards.com/api/mcp` returns **HTTP `404`**.
- The official MCP server URL is **`https://mcp.contentrewards.com/mcp`** (Streamable HTTP, `POST` only; `GET` returns `405`), with a read-only variant at `https://mcp.contentrewards.com/mcp/readonly` ([Content Rewards MCP Server Docs](https://docs.contentrewards.com/api-reference/mcp.md)).
- AutoClip's existing adapter (`src/adapters/content-rewards-mcp.ts`) already targets the correct URL (`CR_MCP_URL = 'https://mcp.contentrewards.com/mcp'`).

### Complete Tool Inventory (44 Tools)

Per the official machine-readable schema at [`https://docs.contentrewards.com/mcp-tools.json`](https://docs.contentrewards.com/mcp-tools.json) and the [MCP Server Documentation](https://docs.contentrewards.com/api-reference/mcp.md) (API version `2026-10-01`, stability `alpha`):

- **Creator Sign-In Tools (7 tools — OAuth sign-in only):**
  1. `get_me` (`org:read`) — Get your `cr_` ID, organizations, and brand accounts.
  2. `list_my_campaigns` (`campaigns:read`) — *"Lists the campaigns you joined or were invited to as a creator, newest first. Only `active` and `paused` campaigns open to the API appear. Campaigns you can no longer see, such as ones you're banned from, are left out."* Supports `cursor`, `limit` (`1`–`25`, default `20`), `status` (`["active", "paused"]`), and `intent`.
  3. `create_my_submission` (`my_submissions:write`) — Submit one of your own posts to a campaign you joined/were invited to.
  4. `list_my_submissions` (`submissions:read`) — List your creator submissions.
  5. `get_my_submission` (`submissions:read`) — Retrieve one of your creator submissions.
  6. `list_my_payouts` (`earnings:read`) — List your creator payouts.
  7. `get_my_balance` (`earnings:read`) — Get your creator balance.
- **Organization / Brand Account / Feedback Tools (37 tools):**
  - Campaign management (`list_campaigns`, `get_campaign`, `get_campaign_budget`, `get_campaign_history`, `list_campaign_resources`, `create_campaign`, `update_campaign`, `fund_campaign`, `get_campaign_backfill`, `backfill_campaign`, `add_campaign_resource`, `move_campaign_resource`, `remove_campaign_resource`) — strictly scoped to an `organization` (`org_…`) the caller owns/administers/moderates.
  - Brand account reads (`list_brand_campaigns`, `get_brand_campaign`, `get_brand_campaign_budget`, `get_brand_campaign_history`, `list_brand_campaign_submissions`, `get_brand_submission_history`, `list_brand_campaign_creators`) — strictly scoped to a `brand_account` (`bra_…`).
  - Submission review/moderation/audience (`list_submissions`, `get_submission`, `get_submission_history`, `get_submission_moderation`, `get_submission_audience`, `approve_submission`, `reject_submission`, `create_submission`).
  - Applications & custom creator terms (`list_applications`, `get_application`, `list_creator_terms`, `get_creator_terms`, `set_creator_terms`, `remove_creator_terms`).
  - Utility (`get_organization`, `get_api_key`, `send_feedback`).

**Conclusion for Q1:** Neither `discover_campaigns`, `search_campaigns`, `list_public_campaigns`, nor `join_campaign` exists on the official MCP server.

### Important Adapter Notes Discovered During Research

1. **List tool `limit` cap is 25 on MCP:** The MCP docs explicitly state: *"List tools take `limit` up to 25, and a larger value returns `invalid_request`"* ([MCP Server Docs — Differences from REST](https://docs.contentrewards.com/api-reference/mcp.md)). Currently, `src/adapters/content-rewards-mcp.ts` passes `{ limit: 50 }` to `list_my_submissions` (line 272), which should be capped at `<= 25` and paginated via `next_cursor`.
2. **RFC 7591 Dynamic Client Registration vs. "Sign in with Content Rewards" (`cr_app_`):**
   - Registered OAuth apps created under an organization's **Settings → Developers** ("Sign in with Content Rewards") are restricted to seeing **only that single organization's campaigns** ([Sign in with Content Rewards — What your app sees](https://docs.contentrewards.com/api-reference/sign-in.md)).
   - By contrast, AutoClip's existing RFC 7591 dynamic public MCP client registration (`POST https://id.contentrewards.com/oauth2/register`) acts as an MCP client for the signed-in creator across all their joined campaigns ([MCP Server Docs — Build an OAuth client](https://docs.contentrewards.com/api-reference/mcp.md)). Keep this flow.
3. **`intent` parameter:** Every MCP tool schema marks `intent` (a one-sentence plain-English reason) as required, though omitting it currently still succeeds ([MCP Server Docs — Tool intent](https://docs.contentrewards.com/api-reference/mcp.md)).

---

## 3. Official Content Rewards REST API & Rate-Limit Constraints

Per the complete documentation index at [`https://docs.contentrewards.com/llms.txt`](https://docs.contentrewards.com/llms.txt), [Introduction](https://docs.contentrewards.com/api-reference/introduction.md), and [Scopes](https://docs.contentrewards.com/api-reference/scopes.md):

- **Base URL:** `https://api.contentrewards.com/v1` (OpenAPI spec at `https://docs.contentrewards.com/openapi.json`).
- **Auth restriction:** REST accepts **only API keys** (`Authorization: Bearer $CONTENT_REWARDS_API_KEY`), which belong to an organization or brand account. Sending an OAuth sign-in access token to `https://api.contentrewards.com` returns `401 invalid_api_key` and counts toward IP blocking ([MCP Server Docs — Sign-in](https://docs.contentrewards.com/api-reference/mcp.md)).
- **No public marketplace endpoint:** `GET /v1/campaigns` returns only the calling organization's own campaigns ([List all campaigns](https://docs.contentrewards.com/api-reference/campaigns/list.md)). There is no `/v1/discover`, `/v1/marketplace`, or `/v1/public/campaigns` endpoint in `llms.txt` or `scopes.md`.
- **Rate limits ([Rate limits](https://docs.contentrewards.com/api-reference/rate-limits.md)):**
  - Per key / connected app (`"key"`): **25 req/s** (burst 50).
  - Per organization / signed-in person (`"org"`): **50 req/s** (burst 100).
  - During `alpha`, general request-rate limits are reported via `RateLimit-Policy` / `RateLimit` headers without enforcement, while per-endpoint limits (e.g., `my_submissions.create`: 60/min; `feedback.create`: 10/min, 200/day) and IP-level abuse blocks (`403` without error object for very high traffic; `429` for repeated invalid keys) **are** enforced.
  - Access tokens expire after **10 minutes**; refresh tokens are **single-use** (reusing one revokes the sign-in) and last **30 days unused / 90 days max** ([MCP Server Docs — Build an OAuth client](https://docs.contentrewards.com/api-reference/mcp.md)).

**Conclusion for Q2:** Content Rewards does **not** expose a documented public or authenticated JSON REST API for browsing active unjoined public campaigns.

---

## 4. Public Web Discovery Surface (`contentrewards.com/c/discover`)

While no JSON API exists, Content Rewards Inc. publishes **first-party public Markdown alternates** of its Discover marketplace pages:

- **Canonical URL:** `https://contentrewards.com/c/discover` (`https://contentrewards.com/discover` returns HTTP `308` redirect).
- **`robots.txt` policy ([`https://contentrewards.com/robots.txt`](https://contentrewards.com/robots.txt)):**
  - Explicitly sets `Allow: /` (covering `/c/discover*` and `/c/campaigns/*`) for `*` and AI/search crawlers.
  - Explicitly sets `Disallow: /api/` (and internal account/onboarding paths).
- **Available first-party `.md` pages (verified live on 2026-12-29):**
  - `https://contentrewards.com/c/discover.md` — Links to category/platform hubs:
    - `https://contentrewards.com/c/discover/youtube.md` — Returns live aggregate counts (e.g., 414 open YouTube campaigns, median base rate, budget left), a **Newest launches** list, and 24 **Open campaigns** linking to `https://contentrewards.com/c/campaigns/<uuid>`.
    - `https://contentrewards.com/c/discover/clipping.md` — Paginated list of 100 live clipping campaigns per page (`?page=2`, etc.).
    - Also `/ugc.md`, `/tiktok.md`, `/instagram.md`, `/x.md`, `/high-paying.md`, `/music.md`.
  - `https://contentrewards.com/c/campaigns/<uuid>.md` — Returns structured Markdown with:
    - Campaign name, Brand link, Status (`Accepting clips`), Payout model (`Pay per 1,000 views`, etc.), Rate, Supported platforms, Total budget, Estimated budget left, Launch date, Categories, Per-platform min/max payout, and Payout timing.
    - Explicitly states: *"Requirements and payout terms can change. The campaign page and its brief are the source of truth."*
- **Limitations:**
  - Not a versioned API contract; formatting could change without notice.
  - Does **not** include the full campaign rules/brief text, application questions, or any programmatic join action.
  - Aggressive polling from a single IP can still trigger firewall `403` responses.

---

## 5. Recommendation: Safest, TOS-Compliant Design for AutoClip

### Recommended Approach: Deep-Link + MCP Re-Sync (with Optional Best-Effort `.md` Preview)

| Capability | Recommended Mechanism | Why |
| --- | --- | --- |
| **Joining a campaign** | **Deep-link to browser** (`https://contentrewards.com/c/campaigns/<uuid>` or `https://contentrewards.com/c/discover/youtube`), then **auto-sync `list_my_campaigns`** on window focus / "Refresh Joined" button. | No official join API exists; creators must read the authoritative brief, accept campaign disclaimers, and ensure required social accounts are linked on Content Rewards ([Creator Terms §7.5, §14.5](https://contentrewards.com/terms)). |
| **Browsing "Explore Latest" inside AutoClip** | **Tier 1 (zero-risk baseline):** Provide curated deep-link buttons to `contentrewards.com/c/discover/youtube`, `/c/discover/clipping`, and `/c/discover/high-paying` plus a "Sync Joined Bounties" button.<br>**Tier 2 (optional enhanced UI):** Fetch & cache `https://contentrewards.com/c/discover/youtube.md` (and on-demand `/c/campaigns/<uuid>.md` when a user clicks a card) with a 15–30 min local cache, polite single-flight fetches, and a strict graceful fallback to Tier 1 if parsing fails. | Uses only first-party, `robots.txt`-allowed public `.md` pages—never touches disallowed `/api/` endpoints, session cookies, or third-party scrapers. |
| **Requesting first-party API support** | Submit a feature request via the official `send_feedback` MCP tool (or `POST /v1/feedback`) asking for a read-only `discover_campaigns` MCP tool. | Explicitly invited by Content Rewards docs ([`llms.txt` Rule 15](https://docs.contentrewards.com/llms.txt)). |

### What to Avoid
- **Do NOT** call undocumented `/api/*` endpoints on `contentrewards.com` (explicitly disallowed in `robots.txt` and subject to breakage/IP bans).
- **Do NOT** automate campaign joining via scraped session cookies, headless browsers, or third-party Apify scrapers (high TOS/account-ban risk under [Creator Terms §12–§13](https://contentrewards.com/terms)).
- **Do NOT** integrate `https://api.whop.com/api/v1/bounties` expecting Content Rewards clipping campaigns (separate product and company).

---

## Primary Sources

1. Content Rewards MCP Server Documentation: `https://docs.contentrewards.com/api-reference/mcp.md`
2. Content Rewards MCP Machine-Readable Tool Schemas (44 tools): `https://docs.contentrewards.com/mcp-tools.json`
3. Content Rewards API Documentation Index: `https://docs.contentrewards.com/llms.txt`
4. Content Rewards API Introduction: `https://docs.contentrewards.com/api-reference/introduction.md`
5. Content Rewards API Scopes & Endpoints: `https://docs.contentrewards.com/api-reference/scopes.md`
6. Content Rewards List Campaigns (REST): `https://docs.contentrewards.com/api-reference/campaigns/list.md`
7. Content Rewards Sign in with Content Rewards (OAuth): `https://docs.contentrewards.com/api-reference/sign-in.md`
8. Content Rewards Rate Limits: `https://docs.contentrewards.com/api-reference/rate-limits.md`
9. Content Rewards Versioning & Changelog: `https://docs.contentrewards.com/api-reference/versioning.md`
10. Content Rewards Creator Terms of Service: `https://contentrewards.com/terms`
11. Content Rewards `robots.txt`: `https://contentrewards.com/robots.txt`
12. Content Rewards Public Discover Markdown Pages: `https://contentrewards.com/c/discover.md`, `https://contentrewards.com/c/discover/youtube.md`, `https://contentrewards.com/c/discover/clipping.md`
13. Whop Developer Docs — Bounties Overview & API: `https://docs.whop.com/developer/bounties/overview.md`, `https://docs.whop.com/api-reference/bounties/bounty.md`, `https://docs.whop.com/api-reference/bounties/list-bounties.md`
