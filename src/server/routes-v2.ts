import type http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AutoClipDb } from '../infra/db.ts';
import type { CloudMediaStorageAdapter, Clock } from '../infra/schema.ts';
import type { WorkerRunner } from '../worker/runner.ts';
import {
  extractAndSaveHotspots,
  extractYouTubeVideoId,
  listSourceHotspots,
  updateSourceHotspotFlags,
  type HeatmapBucket,
  type HotspotSignalFetcher,
  type RawCommentSignal,
} from '../app/hotspot-service.ts';
import {
  getCostSummary,
  listAllModelRates,
  upsertModelPriceOverride,
} from '../app/cost-service.ts';
import { ExploreBountiesService } from '../app/explore-bounties-service.ts';
import type { GoogleDriveCloudStorageAdapter } from '../adapters/google-drive-storage.ts';
import { syncWhopBounties, type WhopBountiesAdapter } from '../adapters/whop-bounties.ts';
import { ContentRewardsMcpAdapter } from '../adapters/content-rewards-mcp.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import { resolveVenvBinary } from '../adapters/yt-dlp.ts';

const execFileAsync = promisify(execFile);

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

/**
 * Live Hotspot signal fetcher:
 * 1. Fetches YouTube 100-bucket "Most Replayed" heatmap via `yt-dlp --dump-single-json --skip-download`.
 * 2. Fetches top YouTube comments with exact `likeCount` + `totalReplyCount` via `commentThreads.list`
 *    (falling back gracefully to yt-dlp metadata if no API key/OAuth token is available).
 */
export function createLiveHotspotFetcher(options: {
  youtubeApiKey?: string;
  fetchImpl?: typeof fetch;
}): HotspotSignalFetcher {
  const fetchImpl = options.fetchImpl ?? fetch;
  const ytDlpBin = resolveVenvBinary('yt-dlp');
  const metadataCache = new Map<
    string,
    Promise<{
      duration?: number;
      heatmap?: Array<{ start_time: number; end_time: number; value: number }> | null;
      comments?: Array<{ author?: string; text?: string; like_count?: number }>;
    } | null>
  >();

  const loadYtDlpMetadata = (urlOrVideoId: string) => {
    const videoId = urlOrVideoId.startsWith('http') ? extractYouTubeVideoId(urlOrVideoId) : urlOrVideoId;
    const cacheKey = videoId ?? urlOrVideoId;
    const targetUrl = videoId
      ? `https://www.youtube.com/watch?v=${videoId}`
      : urlOrVideoId;
    const cached = metadataCache.get(cacheKey);
    if (cached) return cached;

    const promise = execFileAsync(
      ytDlpBin,
      [
        '--dump-single-json',
        '--skip-download',
        '--no-warnings',
        '--js-runtimes',
        'node',
        '--write-comments',
        '--extractor-args',
        'youtube:comment_sort=top;max_comments=100,100,0,0,1',
        targetUrl,
      ],
      { maxBuffer: 32 * 1024 * 1024, timeout: 60_000 },
    )
      .then(({ stdout }) => JSON.parse(stdout))
      .catch(() => null);

    metadataCache.set(cacheKey, promise);
    promise.finally(() => {
      setTimeout(() => metadataCache.delete(cacheKey), 30_000).unref?.();
    });
    return promise;
  };

  return {
    async fetchYouTubeComments(videoId: string): Promise<RawCommentSignal[]> {
      if (options.youtubeApiKey) {
        const out: RawCommentSignal[] = [];
        let pageToken = '';
        for (let page = 0; page < 2; page++) {
          const url = new URL('https://www.googleapis.com/youtube/v3/commentThreads');
          url.searchParams.set('part', 'snippet');
          url.searchParams.set('videoId', videoId);
          url.searchParams.set('order', 'relevance');
          url.searchParams.set('maxResults', '100');
          url.searchParams.set('textFormat', 'plainText');
          url.searchParams.set('key', options.youtubeApiKey);
          if (pageToken) url.searchParams.set('pageToken', pageToken);

          const res = await fetchImpl(url.toString());
          if (!res.ok) break;
          const data = (await res.json()) as {
            nextPageToken?: string;
            items?: Array<{
              snippet?: {
                totalReplyCount?: number;
                topLevelComment?: {
                  snippet?: {
                    authorDisplayName?: string;
                    textOriginal?: string;
                    likeCount?: number;
                  };
                };
              };
            }>;
          };
          for (const item of data.items ?? []) {
            const top = item.snippet?.topLevelComment?.snippet;
            if (!top?.textOriginal) continue;
            out.push({
              author: top.authorDisplayName ?? 'viewer',
              text: top.textOriginal,
              likeCount: Number(top.likeCount ?? 0),
              replyCount: Number(item.snippet?.totalReplyCount ?? 0),
            });
          }
          if (!data.nextPageToken) break;
          pageToken = data.nextPageToken;
        }
        if (out.length > 0) return out;
      }

      // Fallback: extract top comments directly via local .venv yt-dlp (zero API key needed)
      const info = await loadYtDlpMetadata(videoId);
      if (!info?.comments || !Array.isArray(info.comments)) return [];
      return info.comments
        .filter((c) => typeof c.text === 'string' && c.text.trim().length > 0)
        .map((c) => ({
          author: String(c.author ?? 'viewer'),
          text: String(c.text),
          likeCount: Number(c.like_count ?? 0),
          replyCount: 0,
        }));
    },

    async fetchYouTubeHeatmap(sourceUrl: string): Promise<{ durationSec: number | null; heatmap: HeatmapBucket[] | null }> {
      const info = await loadYtDlpMetadata(sourceUrl);
      if (!info) return { durationSec: null, heatmap: null };
      return {
        durationSec: typeof info.duration === 'number' && Number.isFinite(info.duration) ? info.duration : null,
        heatmap: Array.isArray(info.heatmap) ? info.heatmap : null,
      };
    },
  };
}

export function createV2RouteHandler(deps: {
  db: AutoClipDb;
  clock: Clock;
  worker: WorkerRunner;
  adapters: ExternalAdapters;
  googleDrive?: GoogleDriveCloudStorageAdapter;
  whop?: WhopBountiesAdapter;
  exploreService?: ExploreBountiesService;
  hotspotFetcher?: HotspotSignalFetcher;
}) {
  const exploreService = deps.exploreService ?? new ExploreBountiesService({ nowMs: () => deps.clock.nowMs() });
  const hotspotFetcher = deps.hotspotFetcher ?? createLiveHotspotFetcher({});

  return async function handleV2Routes(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    reqUrl: URL,
    method: string,
  ): Promise<boolean> {
    const pathname = reqUrl.pathname;

    // 1. Explore Latest Bounties
    if (method === 'GET' && pathname === '/api/bounties/explore') {
      const q = reqUrl.searchParams.get('q') ?? undefined;
      const platform = reqUrl.searchParams.get('platform') ?? undefined;
      const forceRefresh = reqUrl.searchParams.get('refresh') === '1';
      const result = await exploreService.explore({ query: q, platform, forceRefresh });
      sendJson(res, 200, result);
      return true;
    }

    // 2. Source Asset Hotspots
    const hotspotsGet = pathname.match(/^\/api\/source-assets\/([^/]+)\/hotspots$/);
    if (method === 'GET' && hotspotsGet) {
      const sourceAssetId = decodeURIComponent(hotspotsGet[1]);
      const hotspots = listSourceHotspots(deps.db, sourceAssetId);
      sendJson(res, 200, { hotspots });
      return true;
    }

    const hotspotsExtract = pathname.match(/^\/api\/source-assets\/([^/]+)\/extract-hotspots$/);
    if (method === 'POST' && hotspotsExtract) {
      const sourceAssetId = decodeURIComponent(hotspotsExtract[1]);
      const nowIso = new Date(deps.clock.nowMs()).toISOString();
      const hotspots = await extractAndSaveHotspots({
        db: deps.db,
        sourceAssetId,
        nowIso,
        fetcher: hotspotFetcher,
      });
      deps.worker.emitEvent('state.changed', { reason: 'hotspots.extracted', sourceAssetId, count: hotspots.length });
      sendJson(res, 200, { hotspots });
      return true;
    }

    const hotspotPatch = pathname.match(/^\/api\/hotspots\/([^/]+)$/);
    if (method === 'PATCH' && hotspotPatch) {
      const hotspotId = decodeURIComponent(hotspotPatch[1]);
      const body = await readJsonBody(req);
      const updated = updateSourceHotspotFlags(deps.db, hotspotId, {
        pinned: typeof body.pinned === 'boolean' ? body.pinned : undefined,
        excluded: typeof body.excluded === 'boolean' ? body.excluded : undefined,
      });
      deps.worker.emitEvent('state.changed', { reason: 'hotspot.updated', hotspotId });
      sendJson(res, 200, updated);
      return true;
    }

    // 3. Cost Ledger & Net ROI
    if (method === 'GET' && pathname === '/api/cost/summary') {
      sendJson(res, 200, getCostSummary(deps.db));
      return true;
    }

    if (method === 'GET' && pathname === '/api/cost/rates') {
      sendJson(res, 200, { rates: listAllModelRates(deps.db) });
      return true;
    }

    if (method === 'PUT' && pathname === '/api/cost/rates') {
      const body = await readJsonBody(req);
      const model = typeof body.model === 'string' ? body.model.trim() : '';
      const inputPerMtokUsd = Number(body.inputPerMtokUsd);
      const outputPerMtokUsd = Number(body.outputPerMtokUsd);
      const cacheReadPerMtokUsd = body.cacheReadPerMtokUsd !== undefined ? Number(body.cacheReadPerMtokUsd) : 0;
      if (!model || !Number.isFinite(inputPerMtokUsd) || !Number.isFinite(outputPerMtokUsd)) {
        sendJson(res, 400, { error: 'Invalid model rate payload' });
        return true;
      }
      const nowIso = new Date(deps.clock.nowMs()).toISOString();
      const rates = upsertModelPriceOverride(
        deps.db,
        {
          model,
          provider: typeof body.provider === 'string' ? body.provider : undefined,
          inputPerMtokUsd,
          outputPerMtokUsd,
          cacheReadPerMtokUsd: Number.isFinite(cacheReadPerMtokUsd) ? cacheReadPerMtokUsd : 0,
        },
        nowIso,
      );
      deps.worker.emitEvent('state.changed', { reason: 'cost.rates_updated', model });
      sendJson(res, 200, { rates });
      return true;
    }

    // 4. Google Drive OAuth & Cloud-Only Storage Status / Offload
    if (method === 'GET' && pathname === '/api/auth/google-drive/status') {
      const status = deps.googleDrive
        ? await deps.googleDrive.getStatus()
        : { connected: false, folderId: null, deleteLocalAfterUpload: true };
      sendJson(res, 200, status);
      return true;
    }

    if (method === 'POST' && pathname === '/api/auth/google-drive/start') {
      if (!deps.googleDrive) {
        sendJson(res, 400, { error: 'Google Drive adapter is not initialized' });
        return true;
      }
      const redirectUri = `${reqUrl.origin}/api/auth/google-drive/callback`;
      const started = deps.googleDrive.beginOAuth(redirectUri);
      sendJson(res, 200, started);
      return true;
    }

    if (method === 'GET' && pathname === '/api/auth/google-drive/callback') {
      if (!deps.googleDrive) {
        sendJson(res, 400, { error: 'Google Drive adapter is not initialized' });
        return true;
      }
      const code = reqUrl.searchParams.get('code');
      const state = reqUrl.searchParams.get('state');
      if (!code || !state) {
        sendJson(res, 400, { error: 'Missing code or state parameter' });
        return true;
      }
      const completed = await deps.googleDrive.completeOAuth({ code, state });
      deps.worker.emitEvent('state.changed', { reason: 'google_drive.connected', folderId: completed.folderId });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<html><body style="font-family:sans-serif;padding:32px"><h2>Google Drive Connected</h2><p>Rendered clips will now upload directly to your <strong>AutoClip Clips</strong> Google Drive folder and be deleted from local disk. You can close this tab.</p></body></html>',
      );
      return true;
    }

    if (method === 'GET' && pathname === '/api/storage/status') {
      const gdriveStatus = deps.googleDrive ? await deps.googleDrive.getStatus() : null;
      const cloudEnabled = await deps.adapters.mediaStorage.isConnected();
      sendJson(res, 200, {
        provider: cloudEnabled ? 'google_drive' : 'local',
        cloudEnabled,
        folderId: gdriveStatus?.folderId ?? null,
        deleteLocalAfterUpload: deps.adapters.mediaStorage.deleteLocalAfterUpload,
      });
      return true;
    }

    const offloadMatch = pathname.match(/^\/api\/clip-versions\/([^/]+)\/offload-cloud$/);
    if (method === 'POST' && offloadMatch) {
      if (!(await deps.adapters.mediaStorage.isConnected())) {
        sendJson(res, 400, {
          error: 'Google Drive is not connected yet. Click Connect Google Drive in AutoClip first.',
        });
        return true;
      }
      const versionId = decodeURIComponent(offloadMatch[1]);
      const row = deps.db.db
        .prepare(`SELECT id, clip_id, video_path FROM clip_versions WHERE id = ?`)
        .get(versionId) as { id: string; clip_id: string; video_path: string | null } | undefined;
      if (!row || !row.video_path) {
        sendJson(res, 404, { error: 'Clip Version local video not found' });
        return true;
      }
      const uploaded = await deps.adapters.mediaStorage.uploadClipFile({
        localPath: row.video_path,
        key: `versions/${row.clip_id}/${row.id}.mp4`,
      });
      deps.db.db
        .prepare(
          `UPDATE clip_versions
           SET cloud_storage_key = ?, cloud_storage_url = ?, video_path = CASE WHEN ? = 1 THEN NULL ELSE video_path END
           WHERE id = ?`,
        )
        .run(uploaded.key, uploaded.url, uploaded.deletedLocal ? 1 : 0, versionId);
      deps.worker.emitEvent('state.changed', { reason: 'clip_version.offloaded_cloud', versionId });
      sendJson(res, 200, uploaded);
      return true;
    }

    // 5. Unified Bounty & Cloud Provider Connections (Content Rewards, Whop, Google Drive, YouTube)
    if (method === 'GET' && pathname === '/api/providers/status') {
      const crAdapter =
        deps.adapters?.bountySource instanceof ContentRewardsMcpAdapter ? deps.adapters.bountySource : null;
      const [crConnected, whopConnected, gdrive] = await Promise.all([
        crAdapter ? crAdapter.isConnected() : Promise.resolve(false),
        deps.whop ? deps.whop.isConnected() : Promise.resolve(false),
        deps.googleDrive
          ? deps.googleDrive.getStatus()
          : Promise.resolve({ connected: false, folderId: null, deleteLocalAfterUpload: true }),
      ]);
      const channelsRow = deps.db.db.prepare(`SELECT COUNT(*) as count FROM channels`).get() as { count: number };
      sendJson(res, 200, {
        contentRewards: { connected: crConnected, authStartUrl: '/api/auth/content-rewards/start', syncUrl: '/api/bounties/sync' },
        whop: { connected: whopConnected, connectUrl: '/api/providers/whop/connect', syncUrl: '/api/providers/whop/sync' },
        googleDrive: { ...gdrive, authStartUrl: '/api/auth/google-drive/start' },
        youtube: { channelCount: Number(channelsRow.count), authStartUrl: '/api/auth/youtube/start' },
      });
      return true;
    }

    if (method === 'POST' && pathname === '/api/providers/whop/connect') {
      if (!deps.whop) {
        sendJson(res, 400, { error: 'Whop adapter is not initialized' });
        return true;
      }
      const body = await readJsonBody(req);
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      const companyId = typeof body.companyId === 'string' ? body.companyId.trim() : undefined;
      if (!apiKey) {
        sendJson(res, 400, { error: 'Missing required field: apiKey' });
        return true;
      }
      await deps.whop.saveCredentials({ apiKey, companyId });
      let syncResult = { synced: 0, created: 0, updated: 0 };
      let syncWarning: string | null = null;
      try {
        syncResult = await syncWhopBounties({
          db: deps.db,
          whop: deps.whop,
          nowIso: new Date(deps.clock.nowMs()).toISOString(),
        });
      } catch (err) {
        syncWarning = err instanceof Error ? err.message : String(err);
      }
      deps.worker.emitEvent('state.changed', { reason: 'whop.connected', ...syncResult });
      sendJson(res, 200, { connected: true, ...syncResult, warning: syncWarning });
      return true;
    }

    if (method === 'POST' && pathname === '/api/providers/whop/sync') {
      if (!deps.whop) {
        sendJson(res, 400, { error: 'Whop adapter is not initialized' });
        return true;
      }
      const result = await syncWhopBounties({
        db: deps.db,
        whop: deps.whop,
        nowIso: new Date(deps.clock.nowMs()).toISOString(),
      });
      deps.worker.emitEvent('state.changed', { reason: 'whop.synced', ...result });
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/providers/whop/disconnect') {
      if (deps.whop) {
        await deps.whop.disconnect();
      }
      deps.worker.emitEvent('state.changed', { reason: 'whop.disconnected' });
      sendJson(res, 200, { connected: false });
      return true;
    }

    return false;
  };
}
