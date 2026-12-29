import test from 'node:test';
import assert from 'node:assert/strict';
import { AutoClipDb } from './db.ts';
import { MIN_FREE_DISK_BYTES } from './quota-and-jobs.ts';

test('AutoClipDb initializes 12 tables, enforces FK and active (clip_id, channel_id) uniqueness while allowing upload_failed retries', () => {
  const db = new AutoClipDb(':memory:');
  try {
    const tables = db.listTables();
    assert.equal(tables.length, 12);
    assert.equal(db.foreignKeysEnabled(), true);

    db.upsertBounty({
      id: 'b1',
      externalId: 'cmp_1',
      name: 'Test Bounty',
      status: 'active',
      type: 'cpm',
      cpmCents: 150,
      rulesJson: JSON.stringify({ minSec: 15, maxSec: 60, requiredHashtags: [] }),
      updatedAt: '2026-12-29T00:00:00Z',
    });
    db.insertSourceAsset({
      id: 'src1',
      bountyId: 'b1',
      sourceUrl: 'https://youtube.com/watch?v=abc',
      createdAt: '2026-12-29T00:00:00Z',
    });
    db.upsertChannel({
      id: 'ch1',
      youtubeChannelId: 'UC_1',
      name: 'Main',
      linkedToContentRewards: true,
      tokenRef: 'yt_ch1',
      createdAt: '2026-12-29T00:00:00Z',
    });
    db.insertClip({
      id: 'c1',
      bountyId: 'b1',
      sourceAssetId: 'src1',
      startMs: 1000,
      endMs: 31000,
      transcript: 'hello world',
      status: 'active',
      createdAt: '2026-12-29T00:00:00Z',
    });
    db.insertClipVersion({
      id: 'v1',
      clipId: 'c1',
      versionNumber: 1,
      parentVersionId: null,
      kind: 'initial',
      status: 'pending_approval',
      recipeJson: '{}',
      changeSummary: 'init',
      createdAt: '2026-12-29T00:00:00Z',
    });

    // First failed upload is allowed
    db.insertPublication({
      id: 'pub_fail',
      bountyId: 'b1',
      clipId: 'c1',
      clipVersionId: 'v1',
      channelId: 'ch1',
      status: 'upload_failed',
      errorMessage: 'network reset',
    });

    // Retry on same (clip_id, channel_id) succeeds because prior row is upload_failed
    db.insertPublication({
      id: 'pub_ok',
      bountyId: 'b1',
      clipId: 'c1',
      clipVersionId: 'v1',
      channelId: 'ch1',
      status: 'published',
      youtubeVideoId: 'yt_123',
      publishedAt: '2026-12-29T00:05:00Z',
    });

    // Second active/published upload for same (clip_id, channel_id) MUST fail unique index
    assert.throws(() => {
      db.insertPublication({
        id: 'pub_dup',
        bountyId: 'b1',
        clipId: 'c1',
        clipVersionId: 'v1',
        channelId: 'ch1',
        status: 'uploading',
      });
    }, /UNIQUE constraint failed/i);
  } finally {
    db.close();
  }
});

test('AutoClipDb claims jobs atomically by priority, lane concurrency, per-channel upload exclusivity, disk guard, and recovers stale leases', () => {
  const db = new AutoClipDb(':memory:');
  try {
    const now = Date.parse('2026-12-29T12:00:00Z');
    db.enqueueJob({ id: 'j_render_1', lane: 'render', payload: {}, nowMs: now });
    db.enqueueJob({ id: 'j_render_2', lane: 'render', payload: {}, nowMs: now + 1 });
    db.enqueueJob({ id: 'j_trans_1', lane: 'transcribe', payload: {}, nowMs: now + 2 });
    db.enqueueJob({ id: 'j_trans_2', lane: 'transcribe', payload: {}, nowMs: now + 3 });
    db.enqueueJob({ id: 'j_up_ch1_a', lane: 'upload', channelId: 'ch1', payload: {}, nowMs: now + 4 });
    db.enqueueJob({ id: 'j_up_ch1_b', lane: 'upload', channelId: 'ch1', payload: {}, nowMs: now + 5 });
    db.enqueueJob({ id: 'j_up_ch2', lane: 'upload', channelId: 'ch2', payload: {}, nowMs: now + 6 });
    db.enqueueJob({ id: 'j_submit', lane: 'submit_cr', payload: {}, nowMs: now + 7 });
    db.enqueueJob({ id: 'j_dl', lane: 'download', payload: {}, nowMs: now + 8 });

    // Under 5 GB free disk: download & render are paused, submit_cr is claimed first!
    const lowDiskClaimed = db.claimJobs({
      nowMs: now + 100,
      freeDiskBytes: MIN_FREE_DISK_BYTES - 1,
      leaseMs: 15_000,
    });
    const ids = lowDiskClaimed.map((j) => j.id);
    assert.equal(ids[0], 'j_submit', 'submit_cr must have highest priority');
    assert.ok(ids.includes('j_up_ch1_a'));
    assert.ok(!ids.includes('j_up_ch1_b'), 'same channel upload must wait');
    assert.ok(ids.includes('j_up_ch2'), 'second channel upload runs in parallel');
    assert.ok(ids.includes('j_trans_1'));
    assert.ok(!ids.includes('j_trans_2'), 'transcribe concurrency is 1');
    assert.ok(!ids.includes('j_render_1'), 'render paused below 5 GB free disk');
    assert.ok(!ids.includes('j_dl'), 'download paused below 5 GB free disk');

    // Recover stale leases after lease expires (> 15s)
    const recovered = db.recoverStaleLeases(now + 20_000);
    assert.equal(recovered, lowDiskClaimed.length);

    // With healthy disk (> 5 GB), render (1) and download are now claimable
    const healthyClaimed = db.claimJobs({
      nowMs: now + 20_100,
      freeDiskBytes: MIN_FREE_DISK_BYTES + 1_000_000,
      leaseMs: 15_000,
    });
    const healthyIds = healthyClaimed.map((j) => j.id);
    assert.ok(healthyIds.includes('j_render_1'));
    assert.ok(!healthyIds.includes('j_render_2'), 'render concurrency is 1');
    assert.ok(healthyIds.includes('j_dl'));
  } finally {
    db.close();
  }
});
