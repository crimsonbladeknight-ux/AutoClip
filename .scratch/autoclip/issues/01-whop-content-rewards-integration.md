# 01: Whop Content Rewards Integration & Submission Research

Type: research
Status: resolved
Blocked by: None

## Question

How can AutoClip ingest **Bounties** (campaign rules, source media links, CPM payout rates, caps, remaining budget) from **Whop Content Rewards** and submit published YouTube URLs back to a **Bounty**?

Specifically investigate primary sources (Whop developer docs, Whop API reference, Whop Content Rewards docs/UI behavior, and terms of service):
1. Does Whop expose an official REST/GraphQL API or webhook for discovering/reading Content Rewards campaigns and submitting clipped video URLs?
2. If not (or only partially), what authentication, session, anti-bot (Cloudflare, etc.), and ToS constraints apply to browser automation (Playwright) vs a semi-automated handoff?
3. What exact fields exist on a Whop Content Rewards bounty (CPM, min/max views, budget remaining, allowed platforms, required hashtags/descriptions, submission verification flow)?

## Answer

See full cited research report: [docs/research/whop-content-rewards.md](../../docs/research/whop-content-rewards.md).

### Key Findings

1. **Two distinct systems exist — and Content Rewards DOES have an official creator submission path via MCP:**
   - **Content Rewards (`contentrewards.com` / legacy Whop app, operated by Content Rewards Inc with Whop handling payouts/KYC):**
     - Its REST API (`https://api.contentrewards.com/v1`) and webhooks (`POST /v1/webhook_endpoints`) are **organization/brand-only** (org API keys, scoped to one org).
     - However, its **official Streamable HTTP MCP server (`https://mcp.contentrewards.com/mcp`)** supports **personal creator sign-in via OAuth 2.0 PKCE + RFC 7591 dynamic client registration (`https://id.contentrewards.com/oauth2/register`)**, exposing `list_my_campaigns` (joined `active`/`paused` campaigns), `create_my_submission` (`my_submissions:write`, 60/min, idempotency-keyed), `list_my_submissions`, `get_my_submission`, `list_my_payouts`, and `get_my_balance`.
     - **Gaps for creators:** No public Discover/browse API, no join/apply API, no creator webhooks, and no creator-accessible endpoints for `CampaignBudget` (`remaining`) or `CampaignResource` (source media links) — those require org owner/admin/moderator access. Legacy Whop-hosted ("earlier version") campaigns are also closed to the API by default.
   - **Whop Native API (`https://api.whop.com/api/v1`):** Exposes **no Content Rewards API**. Its Workforce Bounties API (`/bounties`, `/bounty_submissions`) supports `business_goal_type: "clipping"` and `content_url` deliverables with user OAuth tokens, but is a **fixed-reward-per-winner-slot** task system rather than CPM view-based payouts.

2. **Avoid Playwright automation; use OAuth MCP submission + semi-automated campaign ingestion:**
   - **ToS & Ban Risk:** Whop ToS §5 explicitly forbids automated access/scraping ("robots, spiders, or scrapers") with balance forfeiture risk; Whop Content Rewards ToS requires warranting you are not a bot; Content Rewards Creator Terms §13.3 enforces one account per creator with device/browser fingerprinting where a ban permanently blocks connected YouTube/social accounts.
   - **Anti-Bot:** `whop.com` is behind Cloudflare; `contentrewards.com` is behind AWS CloudFront + Next.js with IP/WAF `403` rate blocking.
   - **Recommended v1 flow:** Human browses Discover, joins a campaign, and provides the campaign ID/source media link (or picks from `list_my_campaigns`); AutoClip uploads to YouTube and immediately calls `create_my_submission` via MCP to beat the **30-minute post-publish submission window** (Creator Terms §7.12). Fall back to semi-automated handoff for legacy Whop-hosted campaigns or Pre-post Review (raw MP4 Draft) campaigns.

3. **Exact Campaign Fields & Payout / Verification Rules:**
   - **Campaign (`cmp_`):** `type` (`cpm` \| `per_post` \| `pool` \| `retainer`), `access` (`open` \| `application`), `status` (`active`, `paused`, `archived`, `draft`, `scheduled`), `description` (brief/rules), `platforms[]` (`youtube`, `tiktok`, `instagram`, `x`, `facebook`) with per-platform `rate` (cents per 1k views or per post) or `country_rates` (viewer country on YouTube/TikTok), `min_payout` / `max_payout` (CPM), `min_views` (`per_post`).
   - **Budget & Media:** `CampaignBudget` (`state`, `budget`, `spent`, `remaining`, `pending_funds`, `refund_hold`, `owed_on_resume`) and `CampaignResource` (`video` \| `image` \| `brand_asset`, uploaded file or Google Drive/Dropbox link).
   - **Fees & Verification:** 10% creator fee on CPM/Pool (0% on Per-post/Retainer ≥$5k budget); linked social account via OAuth or channel-description code required; 30-minute submission window after publish; 0–100 Bot Score fraud check; CPM settles in ~10-day rounds (7-day earning + 3-day hold) over a 30-day tracking window; Whop handles final withdrawals/KYC.
