import crypto from 'node:crypto';
import type { BountySourceAdapter } from '../infra/schema.ts';
import type { SecretStore } from '../infra/secrets.ts';

export const CR_OAUTH_REGISTER_URL = 'https://id.contentrewards.com/oauth2/register';
export const CR_OAUTH_AUTHORIZE_URL = 'https://id.contentrewards.com/oauth2/authorize';
export const CR_OAUTH_TOKEN_URL = 'https://id.contentrewards.com/oauth2/token';
export const CR_MCP_URL = 'https://mcp.contentrewards.com/mcp';
export const CR_TOKEN_REF = 'content_rewards_mcp_oauth';

export interface ContentRewardsOAuthTokens {
  clientId: string;
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
}

export interface PkceSession {
  state: string;
  codeVerifier: string;
  codeChallenge: string;
  clientId: string;
  redirectUri: string;
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export class ContentRewardsMcpAdapter implements BountySourceAdapter {
  private readonly secrets: SecretStore;
  private readonly fetchImpl: typeof fetch;
  private readonly nowMs: () => number;
  private refreshInFlight: Promise<ContentRewardsOAuthTokens> | null = null;
  private pendingSessions = new Map<string, PkceSession>();

  constructor(params: {
    secrets: SecretStore;
    fetchImpl?: typeof fetch;
    nowMs?: () => number;
  }) {
    this.secrets = params.secrets;
    this.fetchImpl = params.fetchImpl ?? fetch;
    this.nowMs = params.nowMs ?? (() => Date.now());
  }

  /**
   * RFC 7591 Dynamic Client Registration + PKCE S256 authorization URL builder.
   */
  async beginOAuth(redirectUri: string): Promise<{ authUrl: string; state: string }> {
    const regRes = await this.fetchImpl(CR_OAUTH_REGISTER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'AutoClip Local',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
    });
    if (!regRes.ok) {
      throw new Error(`Content Rewards OAuth registration failed (${regRes.status}): ${await regRes.text()}`);
    }
    const reg = (await regRes.json()) as { client_id: string };
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const state = crypto.randomBytes(16).toString('base64url');

    this.pendingSessions.set(state, {
      state,
      codeVerifier,
      codeChallenge,
      clientId: reg.client_id,
      redirectUri,
    });

    const url = new URL(CR_OAUTH_AUTHORIZE_URL);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', reg.client_id);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('state', state);
    url.searchParams.set('resource', CR_MCP_URL);
    url.searchParams.set(
      'scope',
      'org:read campaigns:read my_submissions:write submissions:read earnings:read',
    );

    return { authUrl: url.toString(), state };
  }

  async completeOAuth(params: { code: string; state: string }): Promise<ContentRewardsOAuthTokens> {
    const session = this.pendingSessions.get(params.state);
    if (!session) throw new Error('Unknown or expired Content Rewards OAuth state');
    this.pendingSessions.delete(params.state);

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: session.clientId,
      code: params.code,
      redirect_uri: session.redirectUri,
      code_verifier: session.codeVerifier,
      resource: CR_MCP_URL,
    });
    const res = await this.fetchImpl(CR_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) {
      throw new Error(`Content Rewards token exchange failed (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      access_token: string;
      refresh_token: string;
      expires_in?: number;
    };
    const tokens: ContentRewardsOAuthTokens = {
      clientId: session.clientId,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAtMs: this.nowMs() + (data.expires_in ?? 600) * 1000,
    };
    await this.secrets.putToken(CR_TOKEN_REF, JSON.stringify(tokens));
    return tokens;
  }

  async isConnected(): Promise<boolean> {
    const raw = await this.secrets.getToken(CR_TOKEN_REF);
    return raw !== null && raw.length > 0;
  }

  /**
   * Single-flight token refresh: Content Rewards refresh tokens are single-use
   * (reusing one revokes the sign-in), so concurrent callers share one refresh promise.
   */
  async getValidAccessToken(): Promise<string> {
    const raw = await this.secrets.getToken(CR_TOKEN_REF);
    if (!raw) throw new Error('Content Rewards not connected. Sign in via OAuth first.');
    const tokens = JSON.parse(raw) as ContentRewardsOAuthTokens;

    if (this.nowMs() < tokens.expiresAtMs - 30_000) {
      return tokens.accessToken;
    }

    if (!this.refreshInFlight) {
      this.refreshInFlight = this.doRefresh(tokens).finally(() => {
        this.refreshInFlight = null;
      });
    }
    const refreshed = await this.refreshInFlight;
    return refreshed.accessToken;
  }

  private async doRefresh(tokens: ContentRewardsOAuthTokens): Promise<ContentRewardsOAuthTokens> {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: tokens.clientId,
      refresh_token: tokens.refreshToken,
      resource: CR_MCP_URL,
    });
    const res = await this.fetchImpl(CR_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) {
      throw new Error(`Content Rewards token refresh failed (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      access_token: string;
      refresh_token: string;
      expires_in?: number;
    };
    const next: ContentRewardsOAuthTokens = {
      clientId: tokens.clientId,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAtMs: this.nowMs() + (data.expires_in ?? 600) * 1000,
    };
    await this.secrets.putToken(CR_TOKEN_REF, JSON.stringify(next));
    return next;
  }

  private async callMcpTool<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const token = await this.getValidAccessToken();
    const res = await this.fetchImpl(CR_MCP_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: crypto.randomUUID(),
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    if (!res.ok) {
      throw new Error(`MCP tool "${name}" failed (${res.status}): ${await res.text()}`);
    }
    const contentType = res.headers.get('content-type') ?? '';
    let rpc: {
      error?: { message?: string };
      result?: { structuredContent?: T; content?: Array<{ type: string; text?: string }> };
    };
    if (contentType.includes('text/event-stream')) {
      const sseText = await res.text();
      const dataLines = sseText
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .filter((line) => line.length > 0 && line !== '[DONE]');
      const lastJson = dataLines[dataLines.length - 1];
      if (!lastJson) {
        throw new Error(`MCP tool "${name}" returned empty SSE stream`);
      }
      rpc = JSON.parse(lastJson) as typeof rpc;
    } else {
      rpc = (await res.json()) as typeof rpc;
    }
    if (rpc.error) {
      throw new Error(`MCP tool "${name}" error: ${rpc.error.message ?? 'unknown'}`);
    }
    if (rpc.result?.structuredContent !== undefined) {
      return rpc.result.structuredContent;
    }
    const text = rpc.result?.content?.find((c) => c.type === 'text')?.text ?? '{}';
    return JSON.parse(text) as T;
  }

  async listJoinedBounties(): Promise<
    Array<{ externalId: string; name: string; status: string; rawDescription: string }>
  > {
    const data = await this.callMcpTool<{
      data?: Array<{
        id: string;
        name: string;
        status: string;
        description?: string;
      }>;
      campaigns?: Array<{
        id: string;
        name: string;
        status: string;
        description?: string;
      }>;
    }>('list_my_campaigns', { limit: 25 });

    const rows = data.data ?? data.campaigns ?? [];
    return rows.map((c) => ({
      externalId: c.id,
      name: c.name,
      status: c.status,
      rawDescription: c.description ?? '',
    }));
  }

  async createSubmission(input: {
    externalBountyId: string;
    videoUrl: string;
    idempotencyKey: string;
  }): Promise<{ externalSubmissionId: string }> {
    const data = await this.callMcpTool<{ id?: string; submission?: { id: string } }>(
      'create_my_submission',
      {
        campaign: input.externalBountyId,
        url: input.videoUrl,
        idempotency_key: input.idempotencyKey,
        intent: 'Submit operator-approved YouTube Short to joined Content Rewards campaign',
      },
    );
    const id = data.id ?? data.submission?.id;
    if (!id) throw new Error('Content Rewards create_my_submission returned no submission id');
    return { externalSubmissionId: id };
  }

  async listSubmissions(): Promise<
    Array<{
      externalSubmissionId: string;
      status: string;
      flagged: boolean;
      reviewComment: string | null;
    }>
  > {
    const data = await this.callMcpTool<{
      data?: Array<{
        id: string;
        status: string;
        flagged?: boolean;
        review_comment?: string | null;
      }>;
      submissions?: Array<{
        id: string;
        status: string;
        flagged?: boolean;
        review_comment?: string | null;
      }>;
    }>('list_my_submissions', { limit: 25 });

    return (data.data ?? data.submissions ?? []).map((s) => ({
      externalSubmissionId: s.id,
      status: s.status,
      flagged: Boolean(s.flagged),
      reviewComment: s.review_comment ?? null,
    }));
  }

  async listPayouts(): Promise<
    Array<{
      externalPayoutId: string;
      externalBountyId: string | null;
      amountCents: number;
      status: string;
      settledAt: string;
    }>
  > {
    const data = await this.callMcpTool<{
      data?: Array<{
        id: string;
        campaign_id?: string | null;
        amount?: { value: number } | number;
        status: string;
        settled_at?: string;
        created_at?: string;
      }>;
      payouts?: Array<{
        id: string;
        campaign_id?: string | null;
        amount?: { value: number } | number;
        status: string;
        settled_at?: string;
        created_at?: string;
      }>;
    }>('list_my_payouts', { limit: 25 });

    return (data.data ?? data.payouts ?? []).map((p) => ({
      externalPayoutId: p.id,
      externalBountyId: p.campaign_id ?? null,
      amountCents: typeof p.amount === 'number' ? p.amount : Number(p.amount?.value ?? 0),
      status: p.status,
      settledAt: p.settled_at ?? p.created_at ?? new Date(this.nowMs()).toISOString(),
    }));
  }
}
