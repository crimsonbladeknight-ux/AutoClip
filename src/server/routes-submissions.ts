import type http from 'node:http';
import type { AutoClipDb } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import type { WorkerRunner } from '../worker/runner.ts';
import {
  enqueueSubmissionForPublication,
  listManualHandoffAlerts,
  syncSubmissionsFromContentRewards,
} from '../app/submission-service.ts';

export interface SubmissionRouteContext {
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

export function createSubmissionRouteHandler(ctx: SubmissionRouteContext) {
  return async function handleSubmissionRoutes(
    _req: http.IncomingMessage,
    res: http.ServerResponse,
    reqUrl: URL,
    method: string,
  ): Promise<boolean> {
    const pathname = reqUrl.pathname;

    // GET /api/submissions/alerts — urgent manual_handoff_required alerts with copyable YouTube URLs
    if (method === 'GET' && pathname === '/api/submissions/alerts') {
      sendJson(res, 200, { alerts: listManualHandoffAlerts(ctx.db) });
      return true;
    }

    // POST /api/submissions/sync — immediate list_my_submissions sync
    if (method === 'POST' && pathname === '/api/submissions/sync') {
      const result = await syncSubmissionsFromContentRewards({
        db: ctx.db,
        adapters: ctx.adapters,
      });
      ctx.worker.emitEvent('state.changed', {
        reason: 'submissions.synced',
        ...result,
      });
      sendJson(res, 200, result);
      return true;
    }

    // POST /api/publications/:id/submit — trigger/retry submit_cr for a Publication
    const submitMatch = pathname.match(/^\/api\/publications\/([^/]+)\/submit$/);
    if (method === 'POST' && submitMatch) {
      const publicationId = decodeURIComponent(submitMatch[1]);
      const result = enqueueSubmissionForPublication({
        db: ctx.db,
        adapters: ctx.adapters,
        publicationId,
      });
      if (!result.ok) {
        sendJson(res, 409, result);
        return true;
      }
      ctx.worker.emitEvent('state.changed', {
        reason: 'submission.enqueued',
        publicationId,
        submissionId: result.submissionId,
      });
      sendJson(res, 201, result);
      return true;
    }

    return false;
  };
}
