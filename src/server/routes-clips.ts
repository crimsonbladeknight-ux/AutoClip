import fs from 'node:fs';
import type { RouteContext } from './routes-bounties.ts';
import {
  retryFailedRender,
  triggerClipGeneration,
  unlockClipDedup,
} from '../app/clip-pipeline.ts';

/**
 * Ticket 03 routes: Generate Clips pipeline trigger, one-click render_failed retry,
 * explicit dedup unlock, and HTTP Range-request MP4 streaming for Split Studio.
 */
export async function handleClipRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, method, pathname, db, worker, readJsonBody, sendJson } = ctx;

  // Trigger Generate Clips pipeline
  const genMatch = pathname.match(/^\/api\/bounties\/([^/]+)\/generate-clips$/);
  if (method === 'POST' && genMatch) {
    const bountyId = decodeURIComponent(genMatch[1]);
    const body = await readJsonBody();
    const sourceAssetId = typeof body.sourceAssetId === 'string' ? body.sourceAssetId : '';
    if (!sourceAssetId) {
      sendJson(400, { error: 'Missing required field: sourceAssetId' });
      return true;
    }
    try {
      const result = triggerClipGeneration({
        db,
        worker,
        bountyId,
        sourceAssetId,
        clipCount: body.clipCount != null ? Number(body.clipCount) : undefined,
        versionsPerClip: body.versionsPerClip != null ? Number(body.versionsPerClip) : undefined,
      });
      sendJson(202, result);
    } catch (err) {
      sendJson(400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  // One-click render_failed retry
  const retryMatch = pathname.match(/^\/api\/clip-versions\/([^/]+)\/retry-render$/);
  if (method === 'POST' && retryMatch) {
    const clipVersionId = decodeURIComponent(retryMatch[1]);
    try {
      const result = retryFailedRender({ db, worker, clipVersionId });
      sendJson(202, result);
    } catch (err) {
      sendJson(400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  // Explicit dedup unlock on a Clip
  const unlockMatch = pathname.match(/^\/api\/clips\/([^/]+)\/unlock-dedup$/);
  if (method === 'POST' && unlockMatch) {
    const clipId = decodeURIComponent(unlockMatch[1]);
    try {
      unlockClipDedup({ db, worker, clipId });
      sendJson(200, { clipId, dedupUnlocked: true });
    } catch (err) {
      sendJson(404, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  // HTTP Range-request MP4 streaming for Split Studio <video> players
  const mediaMatch = pathname.match(/^\/media\/versions\/([^/]+)$/);
  if (method === 'GET' && mediaMatch) {
    const clipVersionId = decodeURIComponent(mediaMatch[1]);
    const row = db.db
      .prepare(`SELECT video_path FROM clip_versions WHERE id = ?`)
      .get(clipVersionId) as { video_path: string | null } | undefined;

    if (!row?.video_path || !fs.existsSync(row.video_path)) {
      sendJson(404, { error: 'Rendered video file not found' });
      return true;
    }

    const stat = fs.statSync(row.video_path);
    const total = stat.size;
    const range = req.headers.range;

    if (range) {
      const m = range.match(/^bytes=(\d*)-(\d*)$/);
      if (!m) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return true;
      }
      const start = m[1] ? Number.parseInt(m[1], 10) : 0;
      const end = m[2] ? Math.min(total - 1, Number.parseInt(m[2], 10)) : total - 1;
      if (start >= total || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return true;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        'Content-Type': 'video/mp4',
      });
      fs.createReadStream(row.video_path, { start, end }).pipe(res);
      return true;
    }

    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(total),
      'Content-Type': 'video/mp4',
    });
    fs.createReadStream(row.video_path).pipe(res);
    return true;
  }

  return false;
}
