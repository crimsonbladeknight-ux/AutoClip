---
id: 01
title: Explore Latest Bounties — Content Rewards Discovery API & MCP Research
label: wayfinder:research
status: closed
assignee: research-agent
blocked_by: []
---

## Question

Can AutoClip programmatically discover **unjoined / latest public Bounties** on Whop Content Rewards (`contentrewards.com`) so the **Bounties → Explore Latest** tab can list them with payout rates, budgets, rules, and join links?

Specifically investigate:
1. Does the official Whop Content Rewards MCP (`https://contentrewards.com/api/mcp`) expose discovery/browse tools beyond `list_my_campaigns` (e.g., `discover_campaigns`, `list_campaigns`, `search_campaigns`, `join_campaign`)?
2. If MCP only exposes joined campaigns, does Whop / Content Rewards expose a documented public/authenticated API or stable JSON endpoint for browsing active public Bounties, and what are its auth/rate-limit constraints?
3. What is the safest, TOS-compliant way to support "Explore Latest" + "Join" from AutoClip (direct API vs deep-link to Content Rewards + auto-sync)?

## Resolution

Research completed against primary sources; full cited report saved to [`../research/01-explore-bounties.md`](../research/01-explore-bounties.md).

- **No discovery or join API/MCP tool exists:** The official Content Rewards MCP server is `https://mcp.contentrewards.com/mcp` (`contentrewards.com/api/mcp` returns `404`). Across all 44 tools in `docs.contentrewards.com/mcp-tools.json`, creator OAuth sign-ins only expose `list_my_campaigns` (already-joined/invited campaigns, max `limit: 25`). The REST API (`api.contentrewards.com/v1`) requires org/brand API keys and is strictly org-scoped.
- **Whop Bounties API is separate:** Content Rewards Inc. is independent of Whop Inc. (Whop processes payouts); `api.whop.com/api/v1/bounties` (`bnty_`) is Whop's separate escrowed-task product, not Content Rewards (`cmp_`) campaigns.
- **Recommendation:** Use **deep-link + MCP re-sync** for joining (`https://contentrewards.com/c/discover/youtube` or `/c/campaigns/<uuid>` in browser → auto-sync `list_my_campaigns` on return). Optionally populate read-only **Explore Latest** preview cards by fetching & caching Content Rewards' first-party, `robots.txt`-allowed public Markdown feeds (`https://contentrewards.com/c/discover/youtube.md` and `/c/campaigns/<uuid>.md`) with graceful fallback to the deep-link CTA; never scrape `/api/` or automate joins. (Note: fix `list_my_submissions` `limit: 50` → `<= 25` in `src/adapters/content-rewards-mcp.ts`.)
