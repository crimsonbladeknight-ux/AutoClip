import crypto from 'node:crypto';
import type http from 'node:http';
import type { AutoClipDb } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import type { StaticEnvConfig } from '../infra/secrets.ts';
import type { WorkerRunner } from '../worker/runner.ts';
import {
  buildYouTubeAuthUrl,
  exchangeCodeForTokens,
  fetchMyYouTubeChannel,
  generatePkcePair,
} from '../adapters/youtube.ts';
import {
  approveAndQueuePublish,
  evaluatePreUploadGuards,
} from '../app/publish-service.ts';

interface PendingOAuthState {
  codeVerifier: string;
  redirectUri: string;
  createdAtMs: number;
}

export interface PublishRouteContext {
  db: AutoClipDb;
  adapters: ExternalAdapters;
  worker: WorkerRunner;
  envConfig: StaticEnvConfig;
  mediaRoot: string;
  publicOrigin: string;
  fetchImpl?: typeof fetch;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export function createPublishRouteHandler(ctx: PublishRouteContext) {
  const pendingStates = new Map<string, PendingOAuthState>();

  return async function handlePublishRoutes(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    reqUrl: URL,
  ): Promise<boolean> {
    const pathname = reqUrl.pathname;
    const method = req.method ?? 'GET';

    // POST /api/auth/youtube/start — start Desktop OAuth PKCE flow for a YouTube Channel
    if (method === 'POST' && pathname === '/api/auth/youtube/start') {
      if (!ctx.envConfig.youtubeClientId) {
        sendJson(res, 400, { error: 'YOUTUBE_CLIENT_ID is not configured in .env' });
        return true;
      }
      const { codeVerifier, codeChallenge } = generatePkcePair();
      const state = crypto.randomBytes(16).toString('hex');
      const redirectUri = `${ctx.publicOrigin}/auth/youtube/callback`;
      pendingStates.set(state, {
        codeVerifier,
        redirectUri,
        createdAtMs: ctx.adapters.clock.nowMs(),
      });
      const authUrl = buildYouTubeAuthUrl({
        clientId: ctx.envConfig.youtubeClientId,
        redirectUri,
        state,
        codeChallenge,
      });
      sendJson(res, 200, { authUrl, state, redirectUri });
      return true;
    }

    // GET /auth/youtube/callback — exchange code, resolve Channel, encrypt token via DPAPI
    if (method === 'GET' && pathname === '/auth/youtube/callback') {
      const code = reqUrl.searchParams.get('code');
      const state = reqUrl.searchParams.get('state');
      const oauthError = reqUrl.searchParams.get('error');
      if (oauthError) {
        sendJson(res, 400, { error: `YouTube OAuth denied: ${oauthError}` });
        return true;
      }
      const pending = state ? pendingStates.get(state) : undefined;
      if (!code || !state || !pending) {
        sendJson(res, 400, { error: 'Invalid or expired OAuth state/code.' });
        return true;
      }
      pendingStates.delete(state);

      const tokens = await exchangeCodeForTokens({
        clientId: ctx.envConfig.youtubeClientId,
        clientSecret: ctx.envConfig.youtubeClientSecret,
        code,
        redirectUri: pending.redirectUri,
        codeVerifier: pending.codeVerifier,
        fetchImpl: ctx.fetchImpl,
      });
      const channelInfo = await fetchMyYouTubeChannel({
        accessToken: tokens.accessToken,
        fetchImpl: ctx.fetchImpl,
      });

      const channelId = `ch_${channelInfo.youtubeChannelId}`;
      const tokenRef = `yt_refresh_${channelInfo.youtubeChannelId}`;
      await ctx.adapters.secrets.putToken(tokenRef, tokens.refreshToken);

      ctx.db.upsertChannel({
        id: channelId,
        youtubeChannelId: channelInfo.youtubeChannelId,
        name: channelInfo.name,
        linkedToContentRewards: false,
        tokenRef,
        createdAt: new Date(ctx.adapters.clock.nowMs()).toISOString(),
      });
      ctx.worker.emitEvent('state.changed', {
        reason: 'channel.connected',
        channelId,
      });

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><html><body style="font-family:sans-serif;padding:24px"><h2>Connected YouTube Channel: ${channelInfo.name}</h2><p>Refresh token encrypted locally via DPAPI. You can close this tab and return to AutoClip.</p></body></html>`,
      );
      return true;
    }

    // POST /api/publish/preflight — live pre-upload guard check
    if (method === 'POST' && pathname === '/api/publish/preflight') {
      const body = await readJsonBody(req);
      const clipId = typeof body.clipId === 'string' ? body.clipId : '';
      const clipVersionId = typeof body.clipVersionId === 'string' ? body.clipVersionId : '';
      const channelId = typeof body.channelId === 'string' ? body.channelId : '';
      if (!clipId || !clipVersionId || !channelId) {
        sendJson(res, 400, { error: 'Missing clipId, clipVersionId, or channelId' });
        return true;
      }
      const guard = evaluatePreUploadGuards(ctx.db, {
        clipId,
        clipVersionId,
        channelId,
        confirmCrossChannel: Boolean(body.confirmCrossChannel),
        overrideUnlinked: Boolean(body.overrideUnlinked),
      });
      sendJson(res, 200, guard);
      return true;
    }

    // POST /api/publish/approve — approve Clip Version for YouTube upload or Pre-post Review MP4 export
    if (method === 'POST' && pathname === '/api/publish/approve') {
      const body = await readJsonBody(req);
      const clipId = typeof body.clipId === 'string' ? body.clipId : '';
      const clipVersionId = typeof body.clipVersionId === 'string' ? body.clipVersionId : '';
      const channelId = typeof body.channelId === 'string' ? body.channelId : '';
      if (!clipId || !clipVersionId || !channelId) {
        sendJson(res, 400, { error: 'Missing clipId, clipVersionId, or channelId' });
        return true;
      }
      const result = await approveAndQueuePublish({
        db: ctx.db,
        adapters: ctx.adapters,
        mediaRoot: ctx.mediaRoot,
        input: {
          clipId,
          clipVersionId,
          channelId,
          confirmCrossChannel: Boolean(body.confirmCrossChannel),
          overrideUnlinked: Boolean(body.overrideUnlinked),
        },
      });
      if (!result.ok) {
        sendJson(res, 409, result);
        return true;
      }
      ctx.worker.emitEvent('state.changed', {
        reason: result.mode === 'export_draft' ? 'publication.exported_draft' : 'publication.queued_upload',
        publicationId: result.publicationId,
      });
      sendJson(res, 201, result);
      return true;
    }

    return false;
  };
}
