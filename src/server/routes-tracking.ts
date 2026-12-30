import type http from 'node:http';
import type { AutoClipDb } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import type { WorkerRunner } from '../worker/runner.ts';
import {
  getEarningsSummary,
  pollDuePublicationStats,
  syncPayoutsFromContentRewards,
} from '../app/tracking-service.ts';

export interface TrackingRouteContext {
  db: AutoClipDb;
  adapters: ExternalAdapters;
  worker: WorkerRunner;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

export function createTrackingRouteHandler(ctx: TrackingRouteContext) {
  return async function handleTrackingRoutes(
    _req: http.IncomingMessage,
    res: http.ServerResponse,
    reqUrl: URL,
    method: string,
  ): Promise<boolean> {
    const pathname = reqUrl.pathname;

    // GET /api/analytics/earnings — per-Bounty & aggregate Est. Net vs Settled Payouts
    if (method === 'GET' && pathname === '/api/analytics/earnings') {
      sendJson(res, 200, getEarningsSummary(ctx.db));
      return true;
    }

    // POST /api/tracking/poll-stats — run tiered YouTube batchGetStats poll now
    if (method === 'POST' && pathname === '/api/tracking/poll-stats') {
      const forceAll = reqUrl.searchParams.get('force') === '1';
      const result = await pollDuePublicationStats({
        db: ctx.db,
        adapters: ctx.adapters,
        forceAll,
      });
      ctx.worker.emitEvent('state.changed', {
        reason: 'stats.polled',
        ...result,
      });
      sendJson(res, 200, result);
      return true;
    }

    // POST /api/tracking/sync-payouts — sync Content Rewards settled payouts
    if (method === 'POST' && pathname === '/api/tracking/sync-payouts') {
      const result = await syncPayoutsFromContentRewards({
        db: ctx.db,
        adapters: ctx.adapters,
      });
      ctx.worker.emitEvent('state.changed', {
        reason: 'payouts.synced',
        ...result,
      });
      sendJson(res, 200, result);
      return true;
    }

    return false;
  };
}
