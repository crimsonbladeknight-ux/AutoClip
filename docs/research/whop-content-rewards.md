# Whop Content Rewards Integration & Submission Research

## Executive Summary

"Whop Content Rewards" spans **two legally and technically distinct products** as of late 2026:

1. **Content Rewards (`contentrewards.com` & legacy Whop-hosted app)** — operated by **Content Rewards Inc** (an independent Delaware corporation that uses Whop for funding, KYC, and withdrawals; [Creator Terms §3, §16](https://contentrewards.com/terms)). This is the **view-based CPM / Per-post / Pool / Retainer clipping & UGC marketplace**.
   - **Official Creator API via MCP (Alpha):** Content Rewards does **not** offer a creator-facing REST API or creator webhooks, **but it does expose an official OAuth 2.0 PKCE + Streamable HTTP MCP server (`https://mcp.contentrewards.com/mcp`)** with creator sign-in tools (`list_my_campaigns`, `create_my_submission`, `list_my_submissions`, `get_my_submission`, `list_my_payouts`, `get_my_balance`, `get_me`) ([Content Rewards MCP Docs](https://docs.contentrewards.com/api-reference/mcp.md); [MCP Tool Schemas](https://docs.contentrewards.com/mcp-tools.json)).
   - **Critical Creator-Side Gaps:** There is **no public Discover/browse API**, no API to join/apply to a campaign, and **no creator-accessible endpoint** for campaign budgets (`remaining`) or campaign resources (source media links) — `get_campaign_budget` and `list_campaign_resources` require organization owner/admin/moderator access ([MCP Docs](https://docs.contentrewards.com/api-reference/mcp.md)).
2. **Whop Native Bounties (`api.whop.com/api/v1/bounties`)** — operated by Whop Inc. Whop's Current API has **no Content Rewards endpoints**, only a **Workforce Bounties API** (`bnty_`, `btys_`) that supports `business_goal_type: "clipping"` and `accepted_deliverable_types: ["content_url", "media"]`, but pays a **fixed reward per winner slot** (`gross_reward_amount` × `accepted_submissions_limit`) rather than CPM/view-based payouts ([Whop Bounties API](https://docs.whop.com/api-reference/bounties/bounty.md); [Whop Earnings Terms](https://whop.com/earnings-terms/)).

**Recommended v1 Architecture for AutoClip:**
- **Semi-automated campaign ingestion + official MCP submission (no Playwright scraping).**
  - **Ingest:** Human browses `contentrewards.com/c/discover` (or Whop Content Rewards), joins the campaign, and pastes the campaign URL/ID + source media link (or selects from `list_my_campaigns` via OAuth MCP after joining).
  - **Submit:** AutoClip authenticates the user via OAuth 2.0 PKCE + RFC 7591 Dynamic Client Registration against `https://id.contentrewards.com` and calls `create_my_submission` on `https://mcp.contentrewards.com/mcp` immediately after YouTube upload — critical because **Content Rewards enforces a 30-minute post-publish submission window** ([Creator Terms §7.12](https://contentrewards.com/terms)).
  - **Fallback:** For legacy Whop-hosted campaigns ("earlier version" campaigns closed to the API) or campaigns requiring Pre-post Review (raw MP4 Drafts), fall back to a semi-automated handoff (pre-filled submission checklist + deep link).
  - **Avoid Playwright automation** against `whop.com` or `contentrewards.com`: Whop's ToS explicitly prohibits automated access/scraping without written consent and sits behind Cloudflare; Content Rewards enforces strict anti-botting/device-fingerprinting and single-account rules where a ban blocks connected social accounts permanently.

---

## 1. Official APIs & Webhooks

### 1.1 Content Rewards Inc (`api.contentrewards.com` & `mcp.contentrewards.com`)

Content Rewards Inc operates both a **REST API (alpha)** and a **Streamable HTTP MCP server (alpha)** ([Introduction](https://docs.contentrewards.com/api-reference/introduction.md); [llms.txt](https://docs.contentrewards.com/llms.txt)).

#### REST API (`https://api.contentrewards.com/v1`) — Organization / Brand Only
- **Auth:** Server-side Bearer API keys (`crk_live_<12>_<38>`) created by organization owners in **Settings → Developers** (or brand admins for read-only brand account keys). Keys cannot be used from browsers (no CORS headers) and are scoped strictly to **their own organization's data** ([Authentication](https://docs.contentrewards.com/api-reference/authentication.md)).
- **Key Endpoints:**
  - `GET /v1/campaigns`, `GET /v1/campaigns/{id}` (`campaigns:read`)
  - `GET /v1/campaigns/{id}/budget` (`campaigns:read`)
  - `GET /v1/campaigns/{id}/resources` (`campaigns:read`) — returns brief resources (Google Drive/Dropbox links, example videos, brand assets)
  - `GET /v1/submissions`, `GET /v1/submissions/{id}` (`submissions:read`)
  - `POST /v1/submissions` (`submissions:write`) — **"Submit a post for a creator"**; requires organization-level writes enabled by support and only works for creators the org already works with (who already have a `cr_` ID from a prior submission or joined the campaign) ([Submit a post for a creator](https://docs.contentrewards.com/api-reference/submissions/create.md)).
  - `POST /v1/submissions/{id}/approve`, `POST /v1/submissions/{id}/reject` (`submissions:review`)
- **Webhooks (`POST /v1/webhook_endpoints`, `webhooks:manage`):** Organization-only (max 10 endpoints per org, Standard Webhooks HMAC-SHA256 `whsec_` signing). Events: `submission.created`, `submission.approved`, `submission.rejected`, `campaign.activated`, `campaign.paused`, `campaign.archived`, `campaign.budget_returned` (pilot) ([Webhooks](https://docs.contentrewards.com/api-reference/webhooks.md)). **No creator-scoped webhooks exist.**
- **Legacy ("Earlier Version") Whop-Hosted Campaigns:** Campaigns started on the earlier Whop-hosted version are **closed to the API** by default (`404 resource_missing` / omitted from lists) until support opens them for an organization ([Introduction §Closed campaigns](https://docs.contentrewards.com/api-reference/introduction.md#closed-campaigns)).

#### MCP Server (`https://mcp.contentrewards.com/mcp`) — Creator-Usable via OAuth 2.0 PKCE
Unlike the REST API, the official MCP server supports **personal creator sign-in** via OAuth 2.0 Authorization Code + PKCE (`S256` required) with **RFC 7591 Dynamic Client Registration** (`POST https://id.contentrewards.com/oauth2/register`, public client with no secret, supports `localhost` / `127.0.0.1` / `[::1]` or `https://` redirect URIs) ([MCP Docs §Build an OAuth client](https://docs.contentrewards.com/api-reference/mcp.md#build-an-oauth-client)).

Creator sign-in tools ([MCP Docs §Sign-in tools](https://docs.contentrewards.com/api-reference/mcp.md#sign-in-tools); [mcp-tools.json](https://docs.contentrewards.com/mcp-tools.json)):

| MCP Tool | Scope | Capabilities & Limits |
| --- | --- | --- |
| `get_me` | `org:read` | Returns creator's `cr_` ID plus any orgs/brand accounts they belong to. |
| `list_my_campaigns` | `campaigns:read` | Lists **`active` and `paused` campaigns the creator has already joined or been invited to** (max `limit: 25`, cursor-paginated). Returns full `Campaign` objects (`id`, `name`, `description`, `platforms[]` with CPM/min/max payout, `type`, `status`, `access`, `visibility`). **Skips legacy/closed campaigns and does NOT list public Discover campaigns.** |
| `create_my_submission` | `my_submissions:write` | Submits the creator's own post URL (`tiktok`, `instagram`, `youtube`, `x`, `facebook`) from a linked social account to a joined campaign. Requires `campaign` (`cmp_...`), `url` (≤1,024 chars), `idempotency_key` (UUID), and `intent` (plain-English reason). Rate limit: **60/min (burst 10)**. Timeout: **up to 50s** while Content Rewards verifies the post with the platform; retry with the **same `idempotency_key`** on `504 timeout` / `503 service_unavailable`. |
| `list_my_submissions` / `get_my_submission` | `submissions:read` | Lists/retrieves creator's own submissions (status, `flagged`, `review_comment`, `post.views/likes/comments/shares/status`). |
| `list_my_payouts` / `get_my_balance` | `earnings:read` | Lists payouts (`paid`, `pending`, `reversed` in integer cents) and Finance available/pending balance. |

**Important OAuth Distinction:**
- **Direct MCP OAuth client (RFC 7591 dynamic registration at `id.contentrewards.com/oauth2/register`):** Works across **all** campaigns the signed-in creator joined on Content Rewards, and the user approves `Read and write` (including `my_submissions:write`) during sign-in ([MCP Docs §Build an OAuth client](https://docs.contentrewards.com/api-reference/mcp.md#build-an-oauth-client)).
- **"Sign in with Content Rewards" Organization OAuth App (`Settings → Developers → OAuth apps`):** Scoped **only to that single organization's campaigns**, cannot call `get_my_balance`, and requires Content Rewards app review before non-tester users can grant `my_submissions:write` ([Sign in with Content Rewards](https://docs.contentrewards.com/api-reference/sign-in.md)).
- **Token Lifecycle:** Access tokens expire in **10 minutes**; refresh tokens are **single-use** (reusing one revokes the sign-in) and expire after **30 days unused** or **90 days max**, after which the user must re-authenticate ([MCP Docs](https://docs.contentrewards.com/api-reference/mcp.md)).

### 1.2 Whop Native API (`https://api.whop.com/api/v1`)
Inspection of Whop's complete Current API and Legacy API documentation indexes ([docs.whop.com/llms.txt](https://docs.whop.com/llms.txt), [Current API index](https://docs.whop.com/_llms/en/for-developers/api-reference/current-api.txt), [Legacy API index](https://docs.whop.com/_llms/en/for-developers/api-reference/legacy-api.txt)) confirms:
- **No Content Rewards API or webhooks exist on `api.whop.com`.**
- Whop's **Workforce Bounties API** (`GET /bounties`, `GET /bounties/{id}`, `POST /bounty_submissions`, `POST /bounty_submissions/{id}/submit`) **does** support user OAuth tokens for discovering open bounties and submitting `content_url` deliverables on bounties with `business_goal_type: "clipping"` ([Bounties API](https://docs.whop.com/api-reference/bounties/bounty.md); [Create Bounty Submission](https://docs.whop.com/api-reference/bounty-submissions/create-bounty-submission.md)).
- However, Whop Workforce Bounties are **fixed-payout per accepted winner slot** (`gross_reward_amount`, `net_reward_amount`, `accepted_submissions_limit`, `spots_remaining`), **not** CPM view-tracking campaigns. If AutoClip ever expands to Whop Workforce Bounties, this REST API can be integrated directly without browser automation.

---

## 2. Auth, Session, Anti-Bot & ToS Constraints (Playwright vs Semi-Automated Handoff)

### 2.1 Terms of Service Constraints
- **Whop Terms of Service ([whop.com/tos/](https://whop.com/tos/), §5 Prohibited Uses — "Don't harm Whop"):**
  > You may not ... "disabling or trying to get around security features that protect our Service; ... **accessing or monitoring any material or information from the Service using any automated means, including robots, spiders, or scrapers; and scraping our services without our written consent.**"
  - Violating §5 risks immediate account termination and **withholding/forfeiture/offset of Whop Balance** (§10).
- **Whop Content Rewards Terms ([whop.com/content-rewards-terms-of-service/](https://whop.com/content-rewards-terms-of-service/), Representations & Warranties — For Participant):**
  - Participant represents and warrants that **(xi) "Participant is not a virtual influencer or bot."**
  - Failure to comply permits immediate termination and withholding/clawback of Whop Credits/payments.
- **Whop Developer Terms ([whop.com/tos-developer-api/](https://whop.com/tos-developer-api/), §4):**
  - Prohibits bypassing API restrictions, circumventing technological measures intended to prevent direct database access, or accessing the Service in an unauthorized manner.
- **Content Rewards Creator Terms ([contentrewards.com/terms](https://contentrewards.com/terms), §9, §12–§14):**
  - Strictly prohibits artificial view/engagement inflation (§12.2) and enforces **one account per Creator** (§13.3).
  - **Device/browser fingerprinting & ban propagation (§13.3):** "CR can detect and block a banned Creator who opens a new account, including through their device or browser." A permanent ban can permanently block all connected social accounts (YouTube, TikTok, Instagram, X, Facebook) from being used on the Platform again, even under a new account.
  - **Account-level unapproved submission throttle (§7.14):** Too many unapproved/rejected/deleted submissions (across the creator or anyone who previously held the linked social account) pauses new submissions based on approval history, Bot Score, and region signals.

### 2.2 Technical & Anti-Bot Constraints
- **`whop.com`:** Served behind **Cloudflare** (`Server: cloudflare`, `CF-RAY` verified via HTTP HEAD on `https://whop.com/discover/`). `whop.com/robots.txt` disallows `/api/`, `/dashboard/`, `/@me/`, `/messages/`. Headless Playwright sessions routinely trigger Cloudflare managed challenges / Turnstile, and session cookies require active user auth + KYC-verified accounts.
- **`contentrewards.com`:** Served behind **AWS CloudFront + Next.js (OpenNext)** (`Server: CloudFront`, `X-Opennext: 1`, `X-Powered-By: Next.js`). `contentrewards.com/robots.txt` disallows `/api/`, `/home`, `/onboarding`, `/session-profile`. Its API gateway/WAF returns bare `403` on high traffic from a single IP or attack-like patterns ([Rate limits](https://docs.contentrewards.com/api-reference/rate-limits.md)).
- **Social Account Verification Prerequisite ([Creator Terms §14](https://contentrewards.com/terms)):**
  - Before submitting to campaigns, creators must link their YouTube/TikTok/Instagram/X/Facebook account in **Settings → Accounts** via **OAuth** (read-only analytics/ownership) or **bio/channel-description verification code** (CR may mandate OAuth migration with 2 weeks' notice). Campaigns can require a connected OAuth account before accepting submissions (§14.5).

### 2.3 Verdict: Playwright vs Official MCP + Semi-Automated Handoff

| Dimension | Playwright Scraping/Automation | Official MCP OAuth + Semi-Automated Handoff |
| --- | --- | --- |
| **ToS Compliance** | **Violates** Whop ToS §5 ("automated means, including robots, spiders, or scrapers"); risks balance forfeiture & permanent ban of linked YouTube channel. | **Fully compliant** — uses Content Rewards' documented OAuth 2.0 PKCE + MCP API (`create_my_submission`, `list_my_campaigns`). |
| **Anti-Bot / Fragility** | High risk: Cloudflare on `whop.com`, DOM churn on Next.js SPA, browser fingerprint checks (`§13.3`). | Zero anti-bot friction; typed JSON schemas (`mcp-tools.json`), idempotency keys, explicit error codes. |
| **Discovery & Brief Ingestion** | Could scrape Discover, but violates ToS and cannot bypass `application`-gated campaigns. | Human browses Discover, joins campaign, pastes source media link (or AutoClip reads joined campaign metadata via `list_my_campaigns`). |
| **Submission Speed (30-min rule)** | Brittle; session expiry can miss the **30-minute post-publish window** (§7.12). | Automated server-side `create_my_submission` immediately after YouTube upload, with `idempotency_key` retry handling. |

---

## 3. Exact Data Fields, Payout Rules & Submission Verification Flow

### 3.1 Campaign Data Fields

#### Current Content Rewards API Schema (`Campaign`, `CampaignBudget`, `CampaignResource`)
Sources: [Campaign object](https://docs.contentrewards.com/api-reference/objects/campaign.md), [Campaign budget object](https://docs.contentrewards.com/api-reference/objects/campaign-budget.md), [Campaign resource object](https://docs.contentrewards.com/api-reference/objects/campaign-resource.md), [Creator Terms §6](https://contentrewards.com/terms).

| Category | Exact Field / Rule | Notes |
| --- | --- | --- |
| **Identity & Lifecycle** | `id` (`cmp_...`), `name`, `description` (brief/rules), `organization` (`org_...`), `status` (`active`, `paused`, `archived`, `draft`, `scheduled`), `planned_launch_at`, `from_earlier_version` | Only `active` campaigns accept submissions and spend budget. |
| **Access & Visibility** | `access` (`open` \| `application`), `visibility` (`public` \| `private`) | `application` campaigns require org approval before submitting. |
| **Campaign Type** | `type`: `cpm` \| `per_post` \| `pool` \| `retainer` | Min budget **$1,000** for `cpm`, `per_post`, `retainer` on new Content Rewards ([Creator Terms §6.1–6.3](https://contentrewards.com/terms)). |
| **Allowed Platforms** | `platforms[].platform`: `youtube`, `tiktok`, `instagram`, `x`, `facebook` | Each platform entry carries its own rate/min/max rules. |
| **CPM / Rate** | `platforms[].rate` (`{value, currency}` in integer cents) **or** `platforms[].country_rates` (`groups[]` with ISO 3166-1 alpha-2 codes + `rate`, `other_countries`, `unknown_country`) | On YouTube & TikTok, country rates use **viewer location**; on Instagram, **posting account follower location**. Rates are **locked at submission time** (§6.11). |
| **Min / Max Caps** | `platforms[].min_payout` (CPM only, integer cents), `platforms[].max_payout` (CPM only, integer cents), `platforms[].min_views` (`per_post` only, integer) | For CPM, a submission earns nothing until reaching `min_payout` and caps at `max_payout`. For `pool`, optional creator-level minimum view threshold across approved clips (§6.7). |
| **Budget Remaining** | `CampaignBudget`: `state` (`funded` \| `unfunded` \| `unknown` \| `unresolved`), `budget`, `spent` (basis: `reserved`, includes CR fee & agency margin), `remaining` (`budget - spent - refund_hold`), `pending_funds`, `refund_hold`, `owed_on_resume` | **Org-only via API.** Creators see budget/progress bar in UI. Never add `pending_funds` or `refund_hold` to `remaining`. |
| **Source Media / Brief Assets** | `CampaignResource`: `id` (`crs_...`), `type` (`video` \| `image` \| `brand_asset`), `kind` (`file` \| `link`), `format` (`mp4`, `mov`, `m4v`, `webm`, `png`, `jpg`, `webp`, `zip`, `pdf`, `psd`, `ai`), `name`, `url` (file download or Google Drive/Dropbox link), `position` | **Org-only via API** (`list_campaign_resources`). Creators view/open them in the campaign brief UI. |
| **Requirements / Hashtags / Audio** | Free-text `description` + UI **Requirements** list + optional **Pre-post Review (Drafts)** + audio links (TikTok/IG) + FTC disclosure requirement | Legacy Whop UI also exposes `Campaign type` (Clipping / UGC / Other), `Brand category`, `Flat fee bonus` (optional), `Available content` (often a Google Doc/Drive link), and `Requirements` ([Whop Content Rewards Docs](https://docs.whop.com/memberships-and-access/third-party-apps/content-rewards.md); [Whop Setup Guide](https://whop.com/blog/set-up-content-rewards.md)). |

### 3.2 Creator Fees & Payout Mechanics
Source: [Creator Terms §5–§7, §11](https://contentrewards.com/terms).
- **Creator Fees:**
  - **10%** on `cpm` and `pool` campaign payouts (§5.1).
  - **10%** on `per_post` and `retainer` campaigns with budget `< $5,000`; **0% ("Premium")** if budget `≥ $5,000` (§5.2).
  - *(Legacy Whop-hosted Content Rewards Terms specify a 10% Content Reward Fee deducted from the Seller's account; [Whop Content Rewards ToS §2.6](https://whop.com/content-rewards-terms-of-service/)).*
- **CPM Payout Timing & Tracking Window:**
  - **Validation Window (§7.3):** Recurring CPM payout rounds normally run a **7-day earning period + 3-day hold** (~10 days per round to settle to Available Balance). First round opens once **both** approval and `min_payout` are met.
  - **Earning / Tracking Window (§7.7):** Normally ends at the earlier of **30 days after first reaching `min_payout`** and the **30-day tracking window from submission** (`post.tracking_ends_at`). Views recorded before approval count once approved; views outside the window do not pay.
  - **Withdrawals (§3.1, §7.4):** Settled Available Balance is withdrawn via **Whop Finance** (typically ~3–5 business days, or instant for a Whop fee; requires Whop KYC).
- **Per-Post / Pool / Retainer:**
  - `per_post`: Reserved on approval; settles in minutes for Verified Orgs or within 3 business days otherwise (once any `min_views` is met).
  - `pool`: Allocated proportionally by counted views when the org ends the pool (or CR after 30 days of no new approvals), 3-day hold.
  - `retainer`: Paid per Cycle (pro-rated or all-or-nothing quota).
- **Clawbacks (§11):** Unsettled credited payouts can be reversed if rejected post-approval or if a fraud/botting flag is upheld; settled Available Balance payouts are not reversed through this process.

### 3.3 Submission & Verification Flow
Sources: [Creator Terms §7–§10, §14](https://contentrewards.com/terms), [Submission object](https://docs.contentrewards.com/api-reference/objects/submission.md), [Whop Content Rewards Guide](https://whop.com/blog/whop-content-rewards.md).

1. **Social Account Link (Prerequisite):** Creator links their YouTube (or TikTok/IG/X/FB) account via OAuth or bio/channel-description code (§14.1).
2. **Optional Pre-post Review (Drafts):** If enabled on the campaign, creator uploads raw MP4 Draft for brand feedback before publishing (§8). Draft approval does not guarantee final payout approval.
3. **Publish & Submit Within 30 Minutes:** Creator publishes the clip publicly on the allowed platform and submits the public URL **within 30 minutes of publishing** (§7.12). One campaign per post; rejected posts cannot be resubmitted (§7.11).
4. **Automated & Fraud Checks:**
   - Content Rewards verifies post ownership and fetches platform stats via social APIs.
   - A third-party **Bot Score (0–100)** fraud-risk score is computed and shown to moderators (§9.1–9.2).
   - *(On Whop-hosted Content Rewards, an AI Content Rewards Reviewer checks submissions against campaign requirements and auto-approves legitimate pending submissions after **48 hours** if the brand does not act; [Whop Blog](https://whop.com/blog/whop-content-rewards.md)).*
   - *(On `contentrewards.com`, if a submission stays `pending` > **7 days**, CR may review and approve/reject it; §7.2).*
5. **Review States & Flags (`Submission`):**
   - `status`: `pending` → `approved` or `rejected` (with `review_comment`).
   - `flagged` (`boolean`) + `flag.cause` (`botting`, `blocked`, `post_deleted`, `other`): An open botting flag pauses payout and blocks brand review until a human at CR resolves it (§9.2–9.3).
   - **Important:** `post.views` is lifetime platform views, **not** necessarily the counted views paid by the campaign ([llms.txt Rule 9](https://docs.contentrewards.com/llms.txt)).
6. **Appeals (§10):** One appeal per decision — within **30 days** for a rejection (unless non-appealable, e.g. Verified Org rejection), **180 days** for a ban or botting decision.

---

## Primary Sources

- Content Rewards API Introduction & OpenAPI: https://docs.contentrewards.com/api-reference/introduction.md
- Content Rewards API Index (`llms.txt`): https://docs.contentrewards.com/llms.txt
- Content Rewards Authentication: https://docs.contentrewards.com/api-reference/authentication.md
- Content Rewards Scopes: https://docs.contentrewards.com/api-reference/scopes.md
- Content Rewards MCP Server & OAuth Client Guide: https://docs.contentrewards.com/api-reference/mcp.md
- Content Rewards MCP Tool Schemas (`mcp-tools.json`): https://docs.contentrewards.com/mcp-tools.json
- Content Rewards Sign in with Content Rewards: https://docs.contentrewards.com/api-reference/sign-in.md
- Content Rewards Campaign Object: https://docs.contentrewards.com/api-reference/objects/campaign.md
- Content Rewards Campaign Budget Object: https://docs.contentrewards.com/api-reference/objects/campaign-budget.md
- Content Rewards Campaign Resource Object: https://docs.contentrewards.com/api-reference/objects/campaign-resource.md
- Content Rewards Submission Object: https://docs.contentrewards.com/api-reference/objects/submission.md
- Content Rewards Submit a Post (`POST /v1/submissions`): https://docs.contentrewards.com/api-reference/submissions/create.md
- Content Rewards Webhooks: https://docs.contentrewards.com/api-reference/webhooks.md
- Content Rewards Rate Limits & Timeouts: https://docs.contentrewards.com/api-reference/rate-limits.md
- Content Rewards Creator Terms of Service (Nov 17, 2026): https://contentrewards.com/terms
- Whop Docs Index (`llms.txt`): https://docs.whop.com/llms.txt
- Whop Current API Index: https://docs.whop.com/_llms/en/for-developers/api-reference/current-api.txt
- Whop Legacy API Index: https://docs.whop.com/_llms/en/for-developers/api-reference/legacy-api.txt
- Whop Content Rewards Help Doc: https://docs.whop.com/memberships-and-access/third-party-apps/content-rewards.md
- Whop Bounties Overview & API Reference: https://docs.whop.com/developer/bounties/overview.md, https://docs.whop.com/api-reference/bounties/bounty.md, https://docs.whop.com/api-reference/bounty-submissions/create-bounty-submission.md
- Whop Terms of Service (Oct 9, 2026): https://whop.com/tos/
- Whop Earnings Terms: https://whop.com/earnings-terms/
- Whop Content Rewards Terms of Service: https://whop.com/content-rewards-terms-of-service/
- Whop Developer API Terms: https://whop.com/tos-developer-api/
- Whop First-Party Content Rewards Guides: https://whop.com/blog/whop-content-rewards.md, https://whop.com/blog/set-up-content-rewards.md
