import crypto from 'node:crypto';
import type { AutoClipDb } from '../infra/db.ts';

export interface RawCommentSignal {
  author: string;
  text: string;
  likeCount: number;
  replyCount: number;
}

export interface HeatmapBucket {
  start_time: number;
  end_time: number;
  value: number;
}

export interface SourceHotspotRecord {
  id: string;
  sourceAssetId: string;
  startSec: number;
  endSec: number;
  score: number;
  signalType: 'comment_cluster' | 'heatmap' | 'hybrid';
  commentCount: number;
  totalLikes: number;
  totalReplies: number;
  heatmapValue: number | null;
  sampleComment: string | null;
  pinned: boolean;
  excluded: boolean;
  createdAt: string;
}

const TIMESTAMP_RE = /(?<![\d:./])(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)(?![\d:.])/g;

/**
 * Extract valid YouTube timestamps from a single comment.
 * Filters out multi-timestamp chapter/index lists (>=3 ascending timestamps)
 * so only genuine single-moment reaction comments (1-2 timestamps) contribute.
 */
export function extractReactionTimestamps(text: string, durationSec: number | null): number[] {
  const found: number[] = [];
  for (const m of text.matchAll(TIMESTAMP_RE)) {
    const h = m[1] !== undefined ? Number(m[1]) : 0;
    const min = Number(m[2]);
    const sec = Number(m[3]);
    if (m[1] === undefined && min >= 60) continue;
    const total = h * 3600 + min * 60 + sec;
    if (durationSec !== null && (total < 0 || total > durationSec)) continue;
    found.push(total);
  }
  if (found.length === 0) return [];
  // Filter chapter/index comments (>= 3 timestamps in non-decreasing order)
  if (found.length >= 3) {
    let ascending = true;
    for (let i = 1; i < found.length; i++) {
      if (found[i] < found[i - 1]) {
        ascending = false;
        break;
      }
    }
    if (ascending) return [];
    // Even non-ascending 4+ timestamp dumps are spam/lists
    if (found.length >= 4) return [];
  }
  return Array.from(new Set(found));
}

export function extractYouTubeVideoId(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return id || null;
    }
    if (u.pathname.startsWith('/shorts/')) {
      return u.pathname.split('/')[2] || null;
    }
    const v = u.searchParams.get('v');
    return v || null;
  } catch {
    return null;
  }
}

export interface ComputeHotspotsInput {
  sourceAssetId: string;
  durationSec: number | null;
  comments: RawCommentSignal[];
  heatmap: HeatmapBucket[] | null;
  nowIso: string;
  clusterRadiusSec?: number;
  heatmapThreshold?: number;
}

/**
 * Pure hotspot fusion engine:
 * 1. Extract reaction timestamps from comments, weighted by `1 + log1p(likes + 2 * replies)`.
 * 2. Cluster comment timestamps within +/-12s.
 * 3. Extract YouTube "Most Replayed" heatmap peaks (`value >= 0.65`, ignoring uncorroborated `t=0` start spikes).
 * 4. Fuse overlapping comment clusters + heatmap peaks into `hybrid` hotspots sorted by descending score.
 */
export function computeSourceHotspots(input: ComputeHotspotsInput): SourceHotspotRecord[] {
  const radius = input.clusterRadiusSec ?? 12;
  const threshold = input.heatmapThreshold ?? 0.65;
  const duration = input.durationSec;

  interface Mention {
    sec: number;
    weight: number;
    likes: number;
    replies: number;
    text: string;
  }

  const mentions: Mention[] = [];
  for (const c of input.comments) {
    const stamps = extractReactionTimestamps(c.text, duration);
    if (stamps.length === 0) continue;
    const likes = Math.max(0, Math.round(c.likeCount || 0));
    const replies = Math.max(0, Math.round(c.replyCount || 0));
    const weight = 1 + Math.log1p(likes + 2 * replies);
    for (const sec of stamps) {
      mentions.push({ sec, weight, likes, replies, text: c.text.trim().slice(0, 220) });
    }
  }

  mentions.sort((a, b) => a.sec - b.sec);

  interface Cluster {
    centerSec: number;
    startSec: number;
    endSec: number;
    commentScore: number;
    commentCount: number;
    totalLikes: number;
    totalReplies: number;
    sampleComment: string | null;
    topWeight: number;
    heatmapValue: number | null;
  }

  const clusters: Cluster[] = [];
  for (const m of mentions) {
    const prev = clusters[clusters.length - 1];
    if (prev && Math.abs(m.sec - prev.centerSec) <= radius) {
      const totalWeight = prev.commentScore + m.weight;
      prev.centerSec = (prev.centerSec * prev.commentScore + m.sec * m.weight) / totalWeight;
      prev.startSec = Math.max(0, Math.min(prev.startSec, m.sec - 5));
      prev.endSec = Math.max(prev.endSec, m.sec + 25);
      prev.commentScore = totalWeight;
      prev.commentCount += 1;
      prev.totalLikes += m.likes;
      prev.totalReplies += m.replies;
      if (m.weight > prev.topWeight) {
        prev.topWeight = m.weight;
        prev.sampleComment = m.text;
      }
    } else {
      clusters.push({
        centerSec: m.sec,
        startSec: Math.max(0, m.sec - 5),
        endSec: m.sec + 25,
        commentScore: m.weight,
        commentCount: 1,
        totalLikes: m.likes,
        totalReplies: m.replies,
        sampleComment: m.text,
        topWeight: m.weight,
        heatmapValue: null,
      });
    }
  }

  // Extract local heatmap peaks above threshold (ignoring uncorroborated t=0 start bucket)
  const rawHeatmap = (input.heatmap ?? []).filter((b) => Number.isFinite(b.value) && b.start_time > 2);
  const peaks: HeatmapBucket[] = [];
  for (let i = 0; i < rawHeatmap.length; i++) {
    const b = rawHeatmap[i];
    if (b.value < threshold) continue;
    const prev = i > 0 ? rawHeatmap[i - 1] : null;
    const next = i < rawHeatmap.length - 1 ? rawHeatmap[i + 1] : null;
    const prevVal = prev && Math.abs(b.start_time - prev.end_time) <= 2 ? prev.value : -1;
    const nextVal = next && Math.abs(next.start_time - b.end_time) <= 2 ? next.value : -1;
    if (b.value >= prevVal && b.value >= nextVal) {
      peaks.push(b);
    }
  }

  // Fuse heatmap peaks into nearby comment clusters or add standalone heatmap hotspots
  for (const p of peaks) {
    const peakMid = (p.start_time + p.end_time) / 2;
    const match = clusters.find((c) => Math.abs(c.centerSec - peakMid) <= radius * 1.5);
    if (match) {
      match.heatmapValue = Math.max(match.heatmapValue ?? 0, p.value);
      match.startSec = Math.max(0, Math.min(match.startSec, p.start_time));
      match.endSec = Math.max(match.endSec, p.end_time + 15);
    } else {
      clusters.push({
        centerSec: peakMid,
        startSec: Math.max(0, p.start_time - 3),
        endSec: Math.max(p.end_time + 15, p.start_time + 25),
        commentScore: 0,
        commentCount: 0,
        totalLikes: 0,
        totalReplies: 0,
        sampleComment: null,
        topWeight: 0,
        heatmapValue: p.value,
      });
    }
  }

  const records: SourceHotspotRecord[] = clusters.map((c) => {
    const clampedEnd = duration !== null ? Math.min(duration, c.endSec) : c.endSec;
    const heatmapBoost = c.heatmapValue !== null ? c.heatmapValue * 8 : 0;
    const hybridBonus = c.commentCount > 0 && c.heatmapValue !== null ? 3 : 0;
    const score = Number((c.commentScore + heatmapBoost + hybridBonus).toFixed(2));
    const signalType: SourceHotspotRecord['signalType'] =
      c.commentCount > 0 && c.heatmapValue !== null
        ? 'hybrid'
        : c.commentCount > 0
          ? 'comment_cluster'
          : 'heatmap';

    return {
      id: `hs_${crypto.randomUUID().slice(0, 12)}`,
      sourceAssetId: input.sourceAssetId,
      startSec: Math.round(c.startSec),
      endSec: Math.max(Math.round(c.startSec) + 5, Math.round(clampedEnd)),
      score,
      signalType,
      commentCount: c.commentCount,
      totalLikes: c.totalLikes,
      totalReplies: c.totalReplies,
      heatmapValue: c.heatmapValue !== null ? Number(c.heatmapValue.toFixed(3)) : null,
      sampleComment: c.sampleComment,
      pinned: false,
      excluded: false,
      createdAt: input.nowIso,
    };
  });

  records.sort((a, b) => b.score - a.score);
  return records.slice(0, 25);
}

export function listSourceHotspots(db: AutoClipDb, sourceAssetId: string): SourceHotspotRecord[] {
  const rows = db.db
    .prepare(
      `SELECT id, source_asset_id, start_sec, end_sec, score, signal_type, comment_count,
              total_likes, total_replies, heatmap_value, sample_comment, pinned, excluded, created_at
       FROM source_hotspots
       WHERE source_asset_id = ?
       ORDER BY pinned DESC, excluded ASC, score DESC`,
    )
    .all(sourceAssetId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    sourceAssetId: String(r.source_asset_id),
    startSec: Number(r.start_sec),
    endSec: Number(r.end_sec),
    score: Number(r.score),
    signalType: String(r.signal_type) as SourceHotspotRecord['signalType'],
    commentCount: Number(r.comment_count),
    totalLikes: Number(r.total_likes),
    totalReplies: Number(r.total_replies),
    heatmapValue: r.heatmap_value === null ? null : Number(r.heatmap_value),
    sampleComment: r.sample_comment === null ? null : String(r.sample_comment),
    pinned: Number(r.pinned) === 1,
    excluded: Number(r.excluded) === 1,
    createdAt: String(r.created_at),
  }));
}

export function saveSourceHotspots(
  db: AutoClipDb,
  sourceAssetId: string,
  hotspots: SourceHotspotRecord[],
): SourceHotspotRecord[] {
  db.db.prepare(`DELETE FROM source_hotspots WHERE source_asset_id = ?`).run(sourceAssetId);
  const insert = db.db.prepare(
    `INSERT INTO source_hotspots (
      id, source_asset_id, start_sec, end_sec, score, signal_type,
      comment_count, total_likes, total_replies, heatmap_value,
      sample_comment, pinned, excluded, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const h of hotspots) {
    insert.run(
      h.id,
      h.sourceAssetId,
      h.startSec,
      h.endSec,
      h.score,
      h.signalType,
      h.commentCount,
      h.totalLikes,
      h.totalReplies,
      h.heatmapValue,
      h.sampleComment,
      h.pinned ? 1 : 0,
      h.excluded ? 1 : 0,
      h.createdAt,
    );
  }
  return listSourceHotspots(db, sourceAssetId);
}

export function updateSourceHotspotFlags(
  db: AutoClipDb,
  hotspotId: string,
  patch: { pinned?: boolean; excluded?: boolean },
): SourceHotspotRecord {
  const existing = db.db
    .prepare(`SELECT id, source_asset_id, pinned, excluded FROM source_hotspots WHERE id = ?`)
    .get(hotspotId) as { id: string; source_asset_id: string; pinned: number; excluded: number } | undefined;
  if (!existing) {
    throw new Error(`Hotspot ${hotspotId} not found`);
  }
  const pinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : existing.pinned;
  const excluded = patch.excluded !== undefined ? (patch.excluded ? 1 : 0) : existing.excluded;
  db.db
    .prepare(`UPDATE source_hotspots SET pinned = ?, excluded = ? WHERE id = ?`)
    .run(pinned, excluded, hotspotId);

  const updated = listSourceHotspots(db, existing.source_asset_id).find((h) => h.id === hotspotId);
  if (!updated) throw new Error(`Hotspot ${hotspotId} disappeared after update`);
  return updated;
}

export interface HotspotSignalFetcher {
  fetchYouTubeComments(videoId: string): Promise<RawCommentSignal[]>;
  fetchYouTubeHeatmap(sourceUrl: string): Promise<{ durationSec: number | null; heatmap: HeatmapBucket[] | null }>;
}

/**
 * Extract and persist Source Hotspots for a Source Asset using injected or live signal fetchers.
 */
export async function extractAndSaveHotspots(input: {
  db: AutoClipDb;
  sourceAssetId: string;
  nowIso: string;
  fetcher: HotspotSignalFetcher;
}): Promise<SourceHotspotRecord[]> {
  const asset = input.db.db
    .prepare(`SELECT id, source_url, duration_sec FROM source_assets WHERE id = ?`)
    .get(input.sourceAssetId) as { id: string; source_url: string | null; duration_sec: number | null } | undefined;
  if (!asset) {
    throw new Error(`Source Asset ${input.sourceAssetId} not found`);
  }

  let comments: RawCommentSignal[] = [];
  let heatmap: HeatmapBucket[] | null = null;
  let durationSec = asset.duration_sec;

  const videoId = extractYouTubeVideoId(asset.source_url);
  if (videoId && asset.source_url) {
    const [commentResult, heatmapResult] = await Promise.allSettled([
      input.fetcher.fetchYouTubeComments(videoId),
      input.fetcher.fetchYouTubeHeatmap(asset.source_url),
    ]);
    if (commentResult.status === 'fulfilled') {
      comments = commentResult.value;
    }
    if (heatmapResult.status === 'fulfilled') {
      heatmap = heatmapResult.value.heatmap;
      if (durationSec === null && heatmapResult.value.durationSec !== null) {
        durationSec = heatmapResult.value.durationSec;
        input.db.db
          .prepare(`UPDATE source_assets SET duration_sec = ? WHERE id = ?`)
          .run(durationSec, asset.id);
      }
    }
  }

  const computed = computeSourceHotspots({
    sourceAssetId: asset.id,
    durationSec,
    comments,
    heatmap,
    nowIso: input.nowIso,
  });
  return saveSourceHotspots(input.db, asset.id, computed);
}
