import type { RouteContext } from './routes-bounties.ts';
import {
  addRevisionComment,
  applyRevisionChanges,
  rejectClip,
  remakeClipVersion,
} from '../app/revision-service.ts';

/**
 * Ticket 04 routes: Revision Comments, Apply Changes (Gemini recipe patch -> v(N+1)),
 * Re-Make Clip (fresh preset/cut -> v(N+1)), and Reject Clip (locks in-flight rendering versions).
 */
export async function handleRevisionRoutes(ctx: RouteContext): Promise<boolean> {
  const { method, pathname, db, adapters, worker, readJsonBody, sendJson } = ctx;

  const commentMatch = pathname.match(/^\/api\/clip-versions\/([^/]+)\/comments$/);
  if (method === 'POST' && commentMatch) {
    const clipVersionId = decodeURIComponent(commentMatch[1]);
    const body = await readJsonBody();
    try {
      const res = addRevisionComment({
        db,
        worker,
        clipVersionId,
        source: body.source === 'youtube_viewer' ? 'youtube_viewer' : 'operator',
        timestampSec: body.timestampSec != null ? Number(body.timestampSec) : null,
        text: typeof body.text === 'string' ? body.text : '',
      });
      sendJson(201, res);
    } catch (err) {
      sendJson(400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const applyMatch = pathname.match(/^\/api\/clip-versions\/([^/]+)\/apply-changes$/);
  if (method === 'POST' && applyMatch) {
    const clipVersionId = decodeURIComponent(applyMatch[1]);
    try {
      const res = await applyRevisionChanges({ db, adapters, worker, clipVersionId });
      sendJson(202, res);
    } catch (err) {
      sendJson(400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const remakeMatch = pathname.match(/^\/api\/clip-versions\/([^/]+)\/remake$/);
  if (method === 'POST' && remakeMatch) {
    const clipVersionId = decodeURIComponent(remakeMatch[1]);
    const body = await readJsonBody();
    try {
      const res = remakeClipVersion({
        db,
        adapters,
        worker,
        clipVersionId,
        commentHint: typeof body.commentHint === 'string' ? body.commentHint : undefined,
      });
      sendJson(202, res);
    } catch (err) {
      sendJson(400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const rejectMatch = pathname.match(/^\/api\/clips\/([^/]+)\/reject$/);
  if (method === 'POST' && rejectMatch) {
    const clipId = decodeURIComponent(rejectMatch[1]);
    try {
      const res = rejectClip({ db, worker, clipId });
      sendJson(200, { clipId, ...res });
    } catch (err) {
      sendJson(404, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  return false;
}
