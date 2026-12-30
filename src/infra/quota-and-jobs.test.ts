import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getPacificDateKey,
  consumeQuota,
  computeRetryDecision,
  selectNextClaimableJobs,
  selectExpiredMediaIds,
  MIN_FREE_DISK_BYTES,
} from './quota-and-jobs.ts';

describe('quota-and-jobs', () => {
  it('computes Pacific Time date key and enforces daily quota caps including shared comment budget', () => {
    // 2026-12-30T07:30:00Z is 2026-12-29 23:30 PST
    assert.equal(getPacificDateKey(Date.parse('2026-12-30T07:30:00Z')), '2026-12-29');
    // 2026-12-30T08:05:00Z is 2026-12-30 00:05 PST
    assert.equal(getPacificDateKey(Date.parse('2026-12-30T08:05:00Z')), '2026-12-30');

    const ok = consumeQuota({ yt_comment_sync: 999, yt_shared_data: 5000 }, 'yt_comment_sync', 1);
    assert.equal(ok.ok, true);
    assert.equal(ok.usage.yt_comment_sync, 1000);
    assert.equal(ok.usage.yt_shared_data, 5001);

    const blocked = consumeQuota(ok.usage, 'yt_comment_sync', 1);
    assert.equal(blocked.ok, false);
  });

  it('classifies retries, parks quota_exhausted, and escalates >30-min CR submissions to manual_handoff', () => {
    assert.deepEqual(
      computeRetryDecision({ lane: 'submit_cr', attempt: 0, errorKind: 'transient', minutesSincePublish: 5 }),
      { action: 'retry', delayMs: 5_000 },
    );
    assert.deepEqual(
      computeRetryDecision({ lane: 'submit_cr', attempt: 1, errorKind: 'transient', minutesSincePublish: 31 }),
      { action: 'manual_handoff', delayMs: null },
    );
    assert.deepEqual(
      computeRetryDecision({ lane: 'upload', attempt: 0, errorKind: 'quota_exhausted' }),
      { action: 'park_until_pt_midnight', delayMs: null },
    );
    assert.deepEqual(
      computeRetryDecision({ lane: 'render', attempt: 3, errorKind: 'transient' }),
      { action: 'dead_letter', delayMs: null },
    );
  });

  it('enforces per-lane concurrency, per-channel upload exclusivity, priority, and 5GB disk guard', () => {
    const claimed = selectNextClaimableJobs({
      nowMs: 1000,
      freeDiskBytes: MIN_FREE_DISK_BYTES + 1,
      running: [{ id: 'r1', lane: 'render' }, { id: 'u0', lane: 'upload', channelId: 'ch1' }],
      queued: [
        { id: 'ren2', lane: 'render', createdAtMs: 10, availableAtMs: 0 },
        { id: 'up_same_ch', lane: 'upload', channelId: 'ch1', createdAtMs: 11, availableAtMs: 0 },
        { id: 'up_other_ch', lane: 'upload', channelId: 'ch2', createdAtMs: 12, availableAtMs: 0 },
        { id: 'cr1', lane: 'submit_cr', createdAtMs: 20, availableAtMs: 0 },
      ],
    });
    assert.deepEqual(claimed.map((j) => j.id), ['cr1', 'up_other_ch']);

    const lowDisk = selectNextClaimableJobs({
      nowMs: 1000,
      freeDiskBytes: MIN_FREE_DISK_BYTES - 1,
      running: [],
      queued: [
        { id: 'dl1', lane: 'download', createdAtMs: 1, availableAtMs: 0 },
        { id: 'cr2', lane: 'submit_cr', createdAtMs: 2, availableAtMs: 0 },
      ],
    });
    assert.deepEqual(lowDisk.map((j) => j.id), ['cr2']);
  });

  it('selects expired media files according to retention windows', () => {
    const D = 86_400_000;
    const now = 100 * D;
    const expired = selectExpiredMediaIds([
      { id: 'raw_active', kind: 'raw_source_video', bountyActiveOrPaused: true, settledAtMs: now - 10 * D },
      { id: 'raw_archived', kind: 'raw_source_video', bountyActiveOrPaused: false, settledAtMs: now - 8 * D },
      { id: 'pub_recent', kind: 'published_version_mp4', settledAtMs: now - 20 * D },
      { id: 'pub_old', kind: 'published_version_mp4', settledAtMs: now - 31 * D },
      { id: 'rej_old', kind: 'unselected_version_mp4', settledAtMs: now - 7 * D },
      { id: 'draft_old', kind: 'draft_export_mp4', settledAtMs: now - 15 * D },
    ], now);
    assert.deepEqual(expired, ['raw_archived', 'pub_old', 'rej_old', 'draft_old']);
  });
});
