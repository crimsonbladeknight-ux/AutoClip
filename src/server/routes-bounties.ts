import type http from 'node:http';
import type { AutoClipDb } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import type { WorkerRunner } from '../worker/runner.ts';
import { ContentRewardsMcpAdapter, CR_TOKEN_REF } from '../adapters/content-rewards-mcp.ts';
import { syncJoinedBounties } from '../app/bounty-sync.ts';

export interface RouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  method: string;
  pathname: string;
  db: AutoClipDb;
  adapters: ExternalAdapters;
  worker: WorkerRunner;
  readJsonBody: () => Promise<Record<string, unknown>>;


  sendJson: (status: number, payload: unknown) => void;
}

/**
 * Ticket 02 routes: Content Rewards OAuth PKCE, Bounty sync, manual/legacy Bounty CRUD,
 * editable rules & remaining-budget overrides, and Source Asset attachment (URL or local path).
 * Returns `true` if the request was handled.
 */
export async function handleBountyRoutes(ctx: RouteContext): Promise<boolean> {
  const { method, pathname, url, db, adapters, worker, readJsonBody, sendJson } = ctx;
  const crAdapter =
    adapters.bountySource instanceof ContentRewardsMcpAdapter ? adapters.bountySource : null;

  // Content Rewards OAuth status
  if (method === 'GET' && pathname === '/api/auth/content-rewards/status') {
    const connected = crAdapter ? await crAdapter.isConnected() : false;
    sendJson(200, { connected });
    return true;
  }

  // Start Content Rewards OAuth PKCE flow
  if (method === 'POST' && pathname === '/api/auth/content-rewards/start') {
    if (!crAdapter) {
      sendJson(400, { error: 'Content Rewards MCP OAuth adapter is not active' });
      return true;
    }
    const redirectUri = `${url.origin}/api/auth/content-rewards/callback`;
    const started = await crAdapter.beginOAuth(redirectUri);
    sendJson(200, started);
    return true;
  }

  // Complete Content Rewards OAuth PKCE callback
  if (method === 'GET' && pathname === '/api/auth/content-rewards/callback') {
    if (!crAdapter) {
      sendJson(400, { error: 'Content Rewards MCP OAuth adapter is not active' });
      return true;
    }
    const oauthError = url.searchParams.get('error');
    if (oauthError) {
      const desc = url.searchParams.get('error_description') ?? oauthError;
      sendJson(400, { error: oauthError, errorDescription: desc });
      return true;
    }
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!code || !state) {
      sendJson(400, { error: 'Missing code or state parameter' });
      return true;
    }
    await crAdapter.completeOAuth({ code, state });
    try {
      await syncJoinedBounties({ db, adapters });
    } catch {
      // Non-fatal: user can manually re-sync from Bounties tab
    }
    worker.emitEvent('state.changed', { reason: 'content_rewards.connected' });
    ctx.res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    ctx.res.end(
      '<html><body style="font-family:sans-serif;padding:32px"><h2>Content Rewards Connected</h2><p>OAuth token encrypted with Windows DPAPI and joined Bounties synced. You can close this tab and return to AutoClip.</p></body></html>',
    );
    return true;
  }

  // Disconnect Content Rewards OAuth
  if (method === 'POST' && pathname === '/api/auth/content-rewards/disconnect') {
    await adapters.secrets.deleteToken(CR_TOKEN_REF);
    worker.emitEvent('state.changed', { reason: 'content_rewards.disconnected' });
    sendJson(200, { connected: false });
    return true;
  }

  // Sync joined Bounties on demand
  if (method === 'POST' && pathname === '/api/bounties/sync') {
    const result = await syncJoinedBounties({ db, adapters });
    worker.emitEvent('state.changed', { reason: 'bounties.synced', ...result });
    sendJson(200, result);
    return true;
  }

  // Create manual / legacy Bounty
  if (method === 'POST' && pathname === '/api/bounties') {
    const body = await readJsonBody();
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      sendJson(400, { error: 'Missing required field: name' });
      return true;
    }
    const nowIso = new Date(adapters.clock.nowMs()).toISOString();
    const id =
      typeof body.id === 'string'
        ? body.id
        : `bty_${adapters.clock.nowMs()}_${Math.random().toString(36).slice(2, 6)}`;
    const rules = (body.rules as Record<string, unknown> | undefined) ?? {
      minSec: 15,
      maxSec: 60,
      requiredHashtags: [],
      notes: '',
      operatorEdited: true,
    };
    db.upsertBounty({
      id,
      externalId: typeof body.externalId === 'string' ? body.externalId : null,
      name,
      status: (body.status as 'active' | 'paused' | 'archived' | 'budget_exhausted') ?? 'active',
      type: (body.type as 'cpm' | 'per_post' | 'pool') ?? 'cpm',
      isLegacy: Boolean(body.isLegacy),
      prePostReview: Boolean(body.prePostReview),
      cpmCents: Number(body.cpmCents ?? 0),
      perPostCents: Number(body.perPostCents ?? 0),
      minViews: Number(body.minViews ?? 0),
      minPayoutCents: body.minPayoutCents != null ? Number(body.minPayoutCents) : null,
      maxPayoutCents: body.maxPayoutCents != null ? Number(body.maxPayoutCents) : null,
      remainingBudgetCents:
        body.remainingBudgetCents != null ? Number(body.remainingBudgetCents) : null,
      rulesJson: JSON.stringify(rules),
      updatedAt: nowIso,
    });
    worker.emitEvent('state.changed', { reason: 'bounty.created', bountyId: id });
    sendJson(201, { id });
    return true;
  }

  // Update Bounty status, operator-edited rules, or remaining budget cap
  const bountyPatch = pathname.match(/^\/api\/bounties\/([^/]+)$/);
  if (method === 'PATCH' && bountyPatch) {
    const id = decodeURIComponent(bountyPatch[1]);
    const body = await readJsonBody();
    const existing = db.db.prepare(`SELECT * FROM bounties WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      sendJson(404, { error: 'Bounty not found' });
      return true;
    }

    const nowIso = new Date(adapters.clock.nowMs()).toISOString();
    const status =
      (body.status as 'active' | 'paused' | 'archived' | 'budget_exhausted') ??
      (existing.status as 'active');

    let rulesJson = String(existing.rules_json);
    if (body.rules && typeof body.rules === 'object') {
      const prev = JSON.parse(rulesJson) as Record<string, unknown>;
      rulesJson = JSON.stringify({
        ...prev,
        ...(body.rules as Record<string, unknown>),
        operatorEdited: true,
      });
    }

    const remainingBudgetCents =
      body.remainingBudgetCents !== undefined
        ? body.remainingBudgetCents === null
          ? null
          : Number(body.remainingBudgetCents)
        : existing.remaining_budget_cents != null
          ? Number(existing.remaining_budget_cents)
          : null;

    db.db
      .prepare(
        `UPDATE bounties SET status = ?, rules_json = ?, remaining_budget_cents = ?, updated_at = ? WHERE id = ?`,
      )
      .run(status, rulesJson, remainingBudgetCents, nowIso, id);

    worker.emitEvent('state.changed', { reason: 'bounty.updated', bountyId: id, status });
    sendJson(200, {
      id,
      status,
      remainingBudgetCents,
      rules: JSON.parse(rulesJson),
    });
    return true;
  }

  // Attach Source Asset via URL or local file path
  const sourceAssetPost = pathname.match(/^\/api\/bounties\/([^/]+)\/source-assets$/);
  if (method === 'POST' && sourceAssetPost) {
    const bountyId = decodeURIComponent(sourceAssetPost[1]);
    const body = await readJsonBody();
    const sourceUrl = typeof body.sourceUrl === 'string' && body.sourceUrl.trim() ? body.sourceUrl.trim() : null;
    const localVideoPath =
      typeof body.localVideoPath === 'string' && body.localVideoPath.trim()
        ? body.localVideoPath.trim()
        : null;
    if (!sourceUrl && !localVideoPath) {
      sendJson(400, { error: 'Provide either sourceUrl or localVideoPath' });
      return true;
    }
    const nowIso = new Date(adapters.clock.nowMs()).toISOString();
    const id = `src_${adapters.clock.nowMs()}_${Math.random().toString(36).slice(2, 6)}`;
    db.insertSourceAsset({
      id,
      bountyId,
      sourceUrl,
      localVideoPath,
      createdAt: nowIso,
    });
    worker.emitEvent('state.changed', {
      reason: 'source_asset.created',
      bountyId,
      sourceAssetId: id,
    });
    sendJson(201, { id, bountyId, sourceUrl, localVideoPath });
    return true;
  }

  return false;
}
