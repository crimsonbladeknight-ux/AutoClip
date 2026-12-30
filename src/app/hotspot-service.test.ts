import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AutoClipDb } from '../infra/db.ts';
import {
  computeSourceHotspots,
  extractAndSaveHotspots,
  extractReactionTimestamps,
  updateSourceHotspotFlags,
} from './hotspot-service.ts';

describe('Source Hotspot extraction (comment timestamps + YouTube heatmap)', () => {
  it('extracts reaction timestamps and filters out >=3-timestamp chapter lists', () => {
    assert.deepEqual(extractReactionTimestamps('3:42 had me crying lmao', 600), [222]);
    assert.deepEqual(extractReactionTimestamps('1:02:15 best part of the pod', 5000), [3735]);
    // Out-of-bounds timestamp clamped out
    assert.deepEqual(extractReactionTimestamps('99:00 fake', 600), []);
    // Chapter list (>=3 ascending timestamps) ignored
    const chapterDump = '0:00 Intro\n2:15 Topic A\n5:30 Topic B\n10:45 Outro';
    assert.deepEqual(extractReactionTimestamps(chapterDump, 1200), []);
  });

  it('clusters comment timestamps weighted by likes+2*replies, fuses heatmap peaks, and ignores t=0 spikes', () => {
    const hotspots = computeSourceHotspots({
      sourceAssetId: 'sa1',
      durationSec: 900,
      nowIso: '2026-12-29T12:00:00Z',
      comments: [
        { author: 'u1', text: '4:10 insane reaction!!', likeCount: 240, replyCount: 35 },
        { author: 'u2', text: '4:15 when he dropped the mic', likeCount: 80, replyCount: 12 },
        { author: 'u3', text: '0:00 Intro\n1:00 Part 1\n3:00 Part 2\n6:00 End', likeCount: 500, replyCount: 50 },
        { author: 'u4', text: '11:20 low engagement note', likeCount: 1, replyCount: 0 },
      ],
      heatmap: [
        { start_time: 0, end_time: 9, value: 1.0 }, // t=0 start spike -> ignored
        { start_time: 243, end_time: 252, value: 0.92 }, // overlaps 4:10-4:15 cluster -> hybrid!
        { start_time: 252, end_time: 261, value: 0.4 },
        { start_time: 500, end_time: 509, value: 0.78 }, // standalone heatmap peak
      ],
    });

    assert.equal(hotspots.length, 3);
    // Top hotspot should be the hybrid 4:10-4:15 cluster + 0.92 heatmap peak
    assert.equal(hotspots[0].signalType, 'hybrid');
    assert.equal(hotspots[0].commentCount, 2);
    assert.equal(hotspots[0].totalLikes, 320);
    assert.equal(hotspots[0].totalReplies, 47);
    assert.equal(hotspots[0].heatmapValue, 0.92);

    // Standalone heatmap peak at 500s should outrank low-engagement 11:20 comment
    assert.equal(hotspots[1].signalType, 'heatmap');
    assert.equal(hotspots[2].signalType, 'comment_cluster');
  });

  it('persists hotspots in SQLite and supports Pin / Exclude toggling', async () => {
    const db = new AutoClipDb(':memory:');
    try {
      const now = '2026-12-29T12:00:00Z';
      db.upsertBounty({ id: 'b1', name: 'Apex', status: 'active', type: 'cpm', rulesJson: '{}', updatedAt: now });
      db.db
        .prepare(`INSERT INTO source_assets (id, bounty_id, source_url, created_at) VALUES ('sa1','b1','https://www.youtube.com/watch?v=dQw4w9WgXcQ',?)`)
        .run(now);

      const saved = await extractAndSaveHotspots({
        db,
        sourceAssetId: 'sa1',
        nowIso: now,
        fetcher: {
          fetchYouTubeComments: async () => [
            { author: 'fan', text: '2:30 gold moment', likeCount: 50, replyCount: 10 },
          ],
          fetchYouTubeHeatmap: async () => ({
            durationSec: 400,
            heatmap: [{ start_time: 148, end_time: 152, value: 0.85 }],
          }),
        },
      });

      assert.equal(saved.length, 1);
      assert.equal(saved[0].signalType, 'hybrid');
      assert.equal(saved[0].pinned, false);

      const pinned = updateSourceHotspotFlags(db, saved[0].id, { pinned: true });
      assert.equal(pinned.pinned, true);
      assert.equal(pinned.excluded, false);
    } finally {
      db.close();
    }
  });
});
