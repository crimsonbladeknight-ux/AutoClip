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
import { ContentRewardsMcpAdapter } from '../adapters/content-rewards-mcp.ts';
import { SwitchableLlmSelectorAdapter } from '../adapters/llm-router.ts';
import { createSettingsRouteHandler } from './routes-settings.ts';
import { syncJoinedBounties } from '../app/bounty-sync.ts';
import { handleBountyRoutes } from './routes-bounties.ts';
import { GoogleYouTubeUploadAdapter } from '../adapters/youtube.ts';
import { executeUploadJob } from '../app/publish-service.ts';
import { createPublishRouteHandler } from './routes-publish.ts';
import {
  executeSubmissionJob,
  syncSubmissionsFromContentRewards,
} from '../app/submission-service.ts';
import { createSubmissionRouteHandler } from './routes-submissions.ts';
import {
  pollDuePublicationStats,
  syncPayoutsFromContentRewards,
} from '../app/tracking-service.ts';
import { createTrackingRouteHandler } from './routes-tracking.ts';
import { YtDlpMediaDownloaderAdapter } from '../adapters/yt-dlp.ts';
import { WhisperWebGpuTranscriberAdapter } from '../adapters/transcriber-whisper.ts';
import { SwitchableTranscriberAdapter } from '../adapters/transcriber-groq.ts';
import { RemotionClipRendererAdapter } from '../adapters/renderer-remotion.ts';
import { registerClipPipelineHandlers } from '../app/clip-pipeline.ts';
import { handleClipRoutes } from './routes-clips.ts';
import { handleRevisionRoutes } from './routes-revisions.ts';
import { handleRetentionRoutes } from './routes-retention.ts';
import { createV2RouteHandler } from './routes-v2.ts';
import { GoogleDriveCloudStorageAdapter } from '../adapters/google-drive-storage.ts';
import { WhopBountiesAdapter } from '../adapters/whop-bounties.ts';
import { recordCostLedgerEntry } from '../app/cost-service.ts';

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
  const db = new AutoClipDb(dbPath);
  const secretsStore = new WindowsDpapiSecretStore(tokensDir);
  let clockNowMs = () => Date.now();
  const llmRouter = new SwitchableLlmSelectorAdapter({
    geminiApiKey: envConfig.geminiApiKey,
    anthropicApiKey: envConfig.anthropicApiKey ?? '',
    onUsage: (event) => {
      try {
        recordCostLedgerEntry(db, event, new Date(clockNowMs()).toISOString());
      } catch {
        // Never fail an LLM operation if cost metering fails
      }
    },
  });
  const googleDrive = new GoogleDriveCloudStorageAdapter({
    clientId: envConfig.youtubeClientId,
    clientSecret: envConfig.youtubeClientSecret,
    secrets: options.adapters?.secrets ?? secretsStore,
    folderId: process.env.GOOGLE_DRIVE_FOLDER_ID,
    deleteLocalAfterUpload: process.env.GOOGLE_DRIVE_KEEP_LOCAL !== 'true',
  });
  const adapters: ExternalAdapters =
    options.adapters ??
    createFakeAdapters({
      clock: { nowMs: () => Date.now() },
      disk: new NodeDiskSpaceProbe(),
      secrets: secretsStore,
      bountySource: new ContentRewardsMcpAdapter({ secrets: secretsStore }),
      mediaDownloader: new YtDlpMediaDownloaderAdapter(),
      transcriber: new SwitchableTranscriberAdapter({
        groqApiKey: envConfig.groqApiKey,
        local: new WhisperWebGpuTranscriberAdapter(),
      }),
      llmSelector: llmRouter,
      clipRenderer: new RemotionClipRendererAdapter(),
      youtubeUpload: new GoogleYouTubeUploadAdapter({
        clientId: envConfig.youtubeClientId,
        clientSecret: envConfig.youtubeClientSecret,
        secrets: secretsStore,
      }),
      mediaStorage: googleDrive,
    });
  clockNowMs = () => adapters.clock.nowMs();

  const whopBounties = new WhopBountiesAdapter({
    secrets: adapters.secrets,
    envApiKey: process.env.WHOP_API_KEY,
    envCompanyId: process.env.WHOP_COMPANY_ID,
  });
  const worker = new WorkerRunner({ db, adapters, mediaRoot });
  registerClipPipelineHandlers(worker);

  worker.registerHandler('sync_cr', async (_job, ctx) => {
    await syncJoinedBounties({ db: ctx.db, adapters: ctx.adapters });
    await syncSubmissionsFromContentRewards({ db: ctx.db, adapters: ctx.adapters });
    await syncPayoutsFromContentRewards({ db: ctx.db, adapters: ctx.adapters });
  });
  worker.registerHandler('poll_stats', async (_job, ctx) => {
    await pollDuePublicationStats({ db: ctx.db, adapters: ctx.adapters });
  });
  worker.registerHandler('submit_cr', async (job, ctx) => {
    const payload = JSON.parse(job.payloadJson) as { publicationId: string };
    const res = await executeSubmissionJob({
      db: ctx.db,
      adapters: ctx.adapters,
      publicationId: payload.publicationId,
    });
    if (!res.ok) {
      if (res.action === 'manual_handoff') {
        worker.emitEvent('state.changed', {
          reason: 'submission.manual_handoff',
          publicationId: payload.publicationId,
          manualUrl: res.manualUrl,
          message: res.message,
        });
      }
      const err = new Error(res.message) as Error & { errorKind?: string };
      err.errorKind = res.action === 'manual_handoff' ? 'permanent' : res.errorKind;
      throw err;
    }
  });
  worker.registerHandler('upload', async (job, ctx) => {
    const payload = JSON.parse(job.payloadJson) as {
      publicationId: string;
      clipId: string;
      clipVersionId: string;
      channelId: string;
    };
    const res = await executeUploadJob({
      db: ctx.db,
      adapters: ctx.adapters,
      mediaRoot,
      payload,
    });
    if (!res.ok) {
      const err = new Error(res.message) as Error & { errorKind?: string };
      err.errorKind = res.errorKind;
      throw err;
    }
  });

  const handlePublishRoutes = createPublishRouteHandler({
    db,
    adapters,
    worker,
    envConfig,
    mediaRoot,
    publicOrigin: `http://${host}:${port}`,
  });
  const handleSubmissionRoutes = createSubmissionRouteHandler({
    db,
    adapters,
    worker,
  });
  const handleTrackingRoutes = createTrackingRouteHandler({
    db,
    adapters,
    worker,
  });
  const handleSettingsRoutes = createSettingsRouteHandler({
    llmRouter,
    worker,
  });
  const handleV2Routes = createV2RouteHandler({
    db,
    clock: adapters.clock,
    worker,
    adapters,
    googleDrive,
    whop: whopBounties,
  });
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
            anthropicApiKey: (envConfig.anthropicApiKey ?? '').length > 0,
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

      const routeCtx = {
        req,
        res,
        url: reqUrl,
        method,
        pathname,
        db,
        adapters,
        worker,
        readJsonBody: () => readJsonBody(req),
        sendJson: (status: number, payload: unknown) => sendJson(res, status, payload),
      };

      if (await handleBountyRoutes(routeCtx)) return;
      if (await handleClipRoutes(routeCtx)) return;
      if (await handleRevisionRoutes(routeCtx)) return;
      if (await handleRetentionRoutes({ ...routeCtx, mediaRoot })) return;

      if (await handlePublishRoutes(req, res, reqUrl)) {
        return;
      }

      if (await handleSubmissionRoutes(req, res, reqUrl, method)) {
        return;
      }

      if (await handleTrackingRoutes(req, res, reqUrl, method)) {
        return;
      }

      if (await handleSettingsRoutes(req, res, reqUrl, method)) {
        return;
      }

      if (await handleV2Routes(req, res, reqUrl, method)) {
        return;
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
