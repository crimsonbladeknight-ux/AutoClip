import type { RouteContext } from './routes-bounties.ts';
import {
  runDiskRetentionCleanup,
  synthesizeViewerCommentRevision,
} from '../app/retention-and-comments.ts';

/**
 * Ticket 08 routes: One-click YouTube viewer-comment synthesis and manual disk retention cleanup.
 */
export async function handleRetentionRoutes(
  ctx: RouteContext & { mediaRoot: string },
): Promise<boolean> {
  const { method, pathname, db, adapters, worker, mediaRoot, readJsonBody, sendJson } = ctx;

  const synthMatch = pathname.match(/^\/api\/publications\/([^/]+)\/synthesize-comments$/);
  if (method === 'POST' && synthMatch) {
    const publicationId = decodeURIComponent(synthMatch[1]);
    const body = await readJsonBody();
    try {
      const result = await synthesizeViewerCommentRevision({
        db,
        adapters,
        worker,
        publicationId,
        maxPages: body.maxPages != null ? Number(body.maxPages) : 2,
      });
      sendJson(202, result);
    } catch (err) {
      sendJson(400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (method === 'POST' && pathname === '/api/retention/cleanup') {
    const result = runDiskRetentionCleanup({ db, adapters, worker, mediaRoot });
    sendJson(200, result);
    return true;
  }

  return false;
}
