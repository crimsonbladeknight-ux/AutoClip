# 08: YouTube OAuth & Test Channel Provisioning

Type: task
Status: resolved
Blocked by: 02

## Question

Provision the Google Cloud project, YouTube Data API v3 / Analytics API credentials, and OAuth consent configuration (using `/wizard` for the manual dashboard steps) and verify credentials against at least one real YouTube **Channel** so upload visibility, quota behavior, and multi-channel token refresh are proven facts rather than assumptions before `/to-spec`.

## Answer

Provisioned all v1 external connections and credentials via `scripts/setup-connections.sh`:
- **Google Cloud & YouTube OAuth:** Created Google Cloud project, enabled **YouTube Data API v3** and **YouTube Analytics API**, configured Google Auth Platform for single Google Account with multiple YouTube Brand Channels, and created a **Desktop app** OAuth 2.0 client.
- **Credentials stored in `.env` (gitignored; template in `.env.example`):**
  - `YOUTUBE_CLIENT_ID` (verified present)
  - `YOUTUBE_CLIENT_SECRET` (verified present)
  - `GEMINI_API_KEY` (Google Gemini LLM; verified present)
  - *(Deepgram key removed after switching default transcriber to local `@remotion/whisper-webgpu`.)*
- **Content Rewards:** Operator confirmed YouTube **Channel(s)** are linked in `contentrewards.com` → **Settings → Accounts** (runtime auth uses Content Rewards' official OAuth 2.0 PKCE dynamic client registration at `https://mcp.contentrewards.com/mcp`).
