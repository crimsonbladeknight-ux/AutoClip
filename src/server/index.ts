import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AutoClipDb } from '../infra/db.ts';
import {
  createFakeAdapters,
  NodeDiskSpaceProbe,
  type ExternalAdapters,
} from '../infra/adapters.ts';
import { loadStaticEnv, WindowsDpapiSecretStore } from '../infra/secrets.ts';
import { MIN_FREE_DISK_BYTES, type JobLane } from '../infra/quota-and-jobs.ts';
import { WorkerRunner, type AppEvent } from '../worker/runner.ts';

export interface AutoClipServerOptions {
  dbPath?: string;
  mediaRoot?: string;
  envFilePath?: string;
  tokensDir?: string;
  host?: string;
  port?: number;
  adapters?: ExternalAdapters;
  autoStartWorker?: boolean;
}

export interface AutoClipServerHandle {
  server: http.Server;
  db: AutoClipDb;
  worker: WorkerRunner;
  adapters: ExternalAdapters;
  url: string;
  close(): Promise<void>;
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

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

export async function createAutoClipServer(
  options: AutoClipServerOptions = {},
): Promise<AutoClipServerHandle> {
  const cwd = process.cwd();
  const dbPath = options.dbPath ?? path.join(cwd, 'data', 'autoclip.db');
  const mediaRoot = options.mediaRoot ?? path.join(cwd, 'media');
  const envFilePath = options.envFilePath ?? path.join(cwd, '.env');
  const tokensDir = options.tokensDir ?? path.join(cwd, 'data', 'tokens');
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4310;

  const envConfig = loadStaticEnv(envFilePath);
  const adapters: ExternalAdapters =
    options.adapters ??
    createFakeAdapters({
      clock: { nowMs: () => Date.now() },
      disk: new NodeDiskSpaceProbe(),
      secrets: new WindowsDpapiSecretStore(tokensDir),
    });

  const db = new AutoClipDb(dbPath);
  const worker = new WorkerRunner({ db, adapters, mediaRoot });
  const sseClients = new Set<http.ServerResponse>();

  const broadcast = (evt: AppEvent) => {
    const frame = `event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`;
    for (const client of sseClients) {
      client.write(frame);
    }
  };
  worker.events.on('event', broadcast);

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', `http://${host}:${port}`);
      const pathname = reqUrl.pathname;
      const method = req.method ?? 'GET';

      if (method === 'GET' && pathname === '/api/health') {
        const freeDiskBytes = await adapters.disk.freeBytes(mediaRoot);
        return sendJson(res, 200, {
          ok: true,
          dbPath,
          journalMode: db.journalMode(),
          foreignKeys: db.foreignKeysEnabled(),
          freeDiskBytes,
          diskPaused: freeDiskBytes < MIN_FREE_DISK_BYTES,
          envConfigured: {
            youtubeClientId: envConfig.youtubeClientId.length > 0,
            youtubeClientSecret: envConfig.youtubeClientSecret.length > 0,
            geminiApiKey: envConfig.geminiApiKey.length > 0,
          },
        });
      }

      if (method === 'GET' && pathname === '/api/state') {
        const nowMs = adapters.clock.nowMs();
        const freeDiskBytes = await adapters.disk.freeBytes(mediaRoot);
        const snap = db.getDashboardSnapshot(nowMs);
        return sendJson(res, 200, {
          ...snap,
          freeDiskBytes,
          diskPaused: freeDiskBytes < MIN_FREE_DISK_BYTES,
          serverTime: new Date(nowMs).toISOString(),
        });
      }

      if (method === 'GET' && pathname === '/api/jobs') {
        return sendJson(res, 200, { jobs: db.listJobs() });
      }

      if (method === 'POST' && pathname === '/api/jobs') {
        const body = await readJsonBody(req);
        const lane = body.lane as JobLane | undefined;
        if (!lane) return sendJson(res, 400, { error: 'Missing required field: lane' });
        const nowMs = adapters.clock.nowMs();
        const id = typeof body.id === 'string' ? body.id : `job_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
        const job = db.enqueueJob({
          id,
          lane,
          channelId: typeof body.channelId === 'string' ? body.channelId : null,
          payload: body.payload ?? {},
          nowMs,
        });
        worker.emitEvent('state.changed', { reason: 'job.enqueued', jobId: job.id });
        return sendJson(res, 201, { job });
      }

      if (method === 'POST' && pathname === '/api/bounties') {
        const body = await readJsonBody(req);
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name) return sendJson(res, 400, { error: 'Missing required field: name' });
        const nowIso = new Date(adapters.clock.nowMs()).toISOString();
        const id = typeof body.id === 'string' ? body.id : `bty_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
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
          rulesJson: JSON.stringify(
            body.rules ?? { minSec: 15, maxSec: 60, requiredHashtags: [], notes: '' },
          ),
          updatedAt: nowIso,
        });
        worker.emitEvent('state.changed', { reason: 'bounty.created', bountyId: id });
        return sendJson(res, 201, { id });
      }

      const bountyPatch = pathname.match(/^\/api\/bounties\/([^/]+)$/);
      if (method === 'PATCH' && bountyPatch) {
        const id = decodeURIComponent(bountyPatch[1]);
        const body = await readJsonBody(req);
        const existing = db.db.prepare(`SELECT * FROM bounties WHERE id = ?`).get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) return sendJson(res, 404, { error: 'Bounty not found' });
        const status = (body.status as 'active' | 'paused' | 'archived' | 'budget_exhausted') ?? (existing.status as 'active');
        const nowIso = new Date(adapters.clock.nowMs()).toISOString();
        db.db.prepare(`UPDATE bounties SET status = ?, updated_at = ? WHERE id = ?`).run(status, nowIso, id);
        worker.emitEvent('state.changed', { reason: 'bounty.updated', bountyId: id, status });
        return sendJson(res, 200, { id, status });
      }

      const sourceAssetPost = pathname.match(/^\/api\/bounties\/([^/]+)\/source-assets$/);
      if (method === 'POST' && sourceAssetPost) {
        const bountyId = decodeURIComponent(sourceAssetPost[1]);
        const body = await readJsonBody(req);
        const sourceUrl = typeof body.sourceUrl === 'string' ? body.sourceUrl.trim() : null;
        if (!sourceUrl) return sendJson(res, 400, { error: 'Missing required field: sourceUrl' });
        const nowIso = new Date(adapters.clock.nowMs()).toISOString();
        const id = `src_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        db.insertSourceAsset({ id, bountyId, sourceUrl, createdAt: nowIso });
        worker.emitEvent('state.changed', { reason: 'source_asset.created', bountyId, sourceAssetId: id });
        return sendJson(res, 201, { id, bountyId, sourceUrl });
      }

      if (method === 'POST' && pathname === '/api/channels') {
        const body = await readJsonBody(req);
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const youtubeChannelId = typeof body.youtubeChannelId === 'string' ? body.youtubeChannelId.trim() : '';
        if (!name || !youtubeChannelId) {
          return sendJson(res, 400, { error: 'Missing required fields: name, youtubeChannelId' });
        }
        const nowIso = new Date(adapters.clock.nowMs()).toISOString();
        const id = typeof body.id === 'string' ? body.id : `ch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        db.upsertChannel({
          id,
          youtubeChannelId,
          name,
          linkedToContentRewards: Boolean(body.linkedToContentRewards),
          tokenRef: typeof body.tokenRef === 'string' ? body.tokenRef : `yt_${id}`,
          createdAt: nowIso,
        });
        worker.emitEvent('state.changed', { reason: 'channel.created', channelId: id });
        return sendJson(res, 201, { id });
      }

      const channelPatch = pathname.match(/^\/api\/channels\/([^/]+)$/);
      if (method === 'PATCH' && channelPatch) {
        const id = decodeURIComponent(channelPatch[1]);
        const body = await readJsonBody(req);
        const linked = body.linkedToContentRewards ? 1 : 0;
        const resUpd = db.db
          .prepare(`UPDATE channels SET linked_to_content_rewards = ? WHERE id = ?`)
          .run(linked, id);
        if (Number(resUpd.changes) === 0) return sendJson(res, 404, { error: 'Channel not found' });
        worker.emitEvent('state.changed', { reason: 'channel.updated', channelId: id });
        return sendJson(res, 200, { id, linkedToContentRewards: Boolean(linked) });
      }

      if (method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        sseClients.add(res);
        const keepalive = setInterval(() => {
          res.write(': keepalive\n\n');
        }, 15_000);
        keepalive.unref?.();
        req.on('close', () => {
          clearInterval(keepalive);
          sseClients.delete(res);
        });
        return;
      }

      sendJson(res, 404, { error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  });

  const listenReady = Promise.withResolvers<void>();
  server.listen(port, host, () => listenReady.resolve());
  await listenReady.promise;

  if (options.autoStartWorker !== false) {
    worker.start();
  }

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const url = `http://${host}:${actualPort}`;

  return {
    server,
    db,
    worker,
    adapters,
    url,
    async close() {
      worker.events.off('event', broadcast);
      for (const client of sseClients) client.end();
      sseClients.clear();
      await worker.stop();
      const closed = Promise.withResolvers<void>();
      server.close((err) => (err ? closed.reject(err) : closed.resolve()));
      await closed.promise;
      db.close();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  createAutoClipServer().then((handle) => {
    console.log(`AutoClip local server listening on ${handle.url} (DB: ${handle.db.dbPath})`);
  });
}
