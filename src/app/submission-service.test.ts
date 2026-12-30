import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AutoClipDb } from '../infra/db.ts';
import { createFakeAdapters } from '../infra/adapters.ts';
import {
  checkSubmissionEligibility,
  enqueueSubmissionForPublication,
  executeSubmissionJob,
  listManualHandoffAlerts,
  syncSubmissionsFromContentRewards,
} from './submission-service.ts';
import { executeUploadJob } from './publish-service.ts';

function seedPublishedFixture(
  db: AutoClipDb,
  opts?: { isLegacy?: boolean; youtubeVideoId?: string | null; pubStatus?: 'published' | 'exported_for_draft'; externalBountyId?: string | null },
) {
  const now = '2026-12-29T12:00:00.000Z';
  db.upsertBounty({
    id: 'b1',
    externalId: opts?.externalBountyId === undefined ? 'cmp_apex_1' : opts.externalBountyId,
    name: 'Apex Podcast Clips',
    status: 'active',
    type: 'cpm',
    isLegacy: opts?.isLegacy ?? false,
    cpmCents: 250,
    rulesJson: JSON.stringify({ minSec: 15, maxSec: 60, requiredHashtags: ['#Apex'] }),
    updatedAt: now,
  });
  db.insertSourceAsset({ id: 'sa1', bountyId: 'b1', sourceUrl: 'https://youtu.be/src', createdAt: now });
  db.upsertChannel({
    id: 'ch1',
    youtubeChannelId: 'UC1',
    name: 'ClipVault Main',
    linkedToContentRewards: true,
    tokenRef: 'yt_refresh_UC1',
    createdAt: now,
  });
  db.insertClip({
    id: 'c1',
    bountyId: 'b1',
    sourceAssetId: 'sa1',
    startMs: 0,
    endMs: 30000,
    transcript: 'hello world',
    status: 'published',
    createdAt: now,
  });
  db.insertClipVersion({
    id: 'v1',
    clipId: 'c1',
    versionNumber: 1,
    parentVersionId: null,
    kind: 'initial',
    status: 'published',
    recipeJson: JSON.stringify({ hook: 'Hook' }),
    changeSummary: 'v1',
    createdAt: now,
  });
  db.insertPublication({
    id: 'pub1',
    bountyId: 'b1',
    clipId: 'c1',
    clipVersionId: 'v1',
    channelId: 'ch1',
    status: opts?.pubStatus ?? 'published',
    youtubeVideoId: opts?.youtubeVideoId === undefined ? 'yt_abc123' : opts.youtubeVideoId,
    publishedAt: now,
  });
}

describe('Ticket 06: 30-min Content Rewards submission, idempotent retries & sync', () => {
  it('blocks Pre-post Review MP4 drafts and legacy Bounties cleanly', () => {
    const dbDraft = new AutoClipDb(':memory:');
    seedPublishedFixture(dbDraft, { pubStatus: 'exported_for_draft', youtubeVideoId: null });
    assert.equal(checkSubmissionEligibility(dbDraft, 'pub1').reason, 'draft_export_not_submittable');
    dbDraft.close();

    const dbLegacy = new AutoClipDb(':memory:');
    seedPublishedFixture(dbLegacy, { isLegacy: true });
    assert.equal(checkSubmissionEligibility(dbLegacy, 'pub1').reason, 'legacy_bounty_not_submittable');
    dbLegacy.close();
  });

  it('reuses persisted idempotencyKey across 504 retries and succeeds on retry inside 30-min window', async () => {
    const db = new AutoClipDb(':memory:');
    seedPublishedFixture(db);
    let nowMs = Date.parse('2026-12-29T12:02:00.000Z');
    const seenKeys: string[] = [];
    let attemptCount = 0;

    const adapters = createFakeAdapters({
      clock: { nowMs: () => nowMs },
      bountySource: {
        listJoinedBounties: async () => [],
        createSubmission: async ({ idempotencyKey }) => {
          seenKeys.push(idempotencyKey);
          attemptCount += 1;
          if (attemptCount === 1) throw new Error('HTTP 504 Gateway Timeout');
          return { externalSubmissionId: 'cr_sub_999' };
        },
        listSubmissions: async () => [
          {
            externalSubmissionId: 'cr_sub_999',
            status: 'approved',
            flagged: false,
            reviewComment: 'Looks great',
          },
        ],
        listPayouts: async () => [],
      },
    });

    const enq = enqueueSubmissionForPublication({ db, adapters, publicationId: 'pub1' });
    assert.equal(enq.ok, true);

    // Attempt 1: 504 → retry scheduled (5000ms)
    const first = await executeSubmissionJob({ db, adapters, publicationId: 'pub1' });
    assert.equal(first.ok, false);
    if (!first.ok) {
      assert.equal(first.action, 'retry');
      assert.equal(first.delayMs, 5_000);
    }

    // Attempt 2: 5s later → succeeds with exact same idempotencyKey
    nowMs += 5_000;
    const second = await executeSubmissionJob({ db, adapters, publicationId: 'pub1' });
    assert.equal(second.ok, true);
    if (second.ok) {
      assert.equal(second.externalSubmissionId, 'cr_sub_999');
    }
    assert.equal(seenKeys.length, 2);
    assert.equal(seenKeys[0], seenKeys[1]);

    // Sync list_my_submissions updates status to approved
    const synced = await syncSubmissionsFromContentRewards({ db, adapters });
    assert.deepEqual(synced, { synced: 1, updated: 1 });
    const subRow = db.db
      .prepare(`SELECT status, flagged, review_comment FROM submissions WHERE publication_id = 'pub1'`)
      .get() as { status: string; flagged: number; review_comment: string | null };
    assert.equal(subRow.status, 'approved');
    assert.equal(subRow.flagged, 0);
    assert.equal(subRow.review_comment, 'Looks great');

    db.close();
  });

  it('escalates to manual_handoff_required past 30 minutes with copyable YouTube Shorts URL', async () => {
    const db = new AutoClipDb(':memory:');
    seedPublishedFixture(db);
    // 32 minutes after publish
    const nowMs = Date.parse('2026-12-29T12:32:00.000Z');
    let mcpCalled = false;
    const adapters = createFakeAdapters({
      clock: { nowMs: () => nowMs },
      bountySource: {
        listJoinedBounties: async () => [],
        createSubmission: async () => {
          mcpCalled = true;
          return { externalSubmissionId: 'should_not_run' };
        },
        listSubmissions: async () => [],
        listPayouts: async () => [],
      },
    });

    const res = await executeSubmissionJob({ db, adapters, publicationId: 'pub1' });
    assert.equal(res.ok, false);
    assert.equal(mcpCalled, false);
    if (!res.ok) {
      assert.equal(res.action, 'manual_handoff');
      assert.equal(res.manualUrl, 'https://youtube.com/shorts/yt_abc123');
    }

    const alerts = listManualHandoffAlerts(db);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].manualUrl, 'https://youtube.com/shorts/yt_abc123');

    db.close();
  });

  it('automatically enqueues highest-priority submit_cr job immediately after YouTube upload succeeds', async () => {
    const db = new AutoClipDb(':memory:');
    seedPublishedFixture(db, { pubStatus: 'published', youtubeVideoId: null });
    db.db.prepare(`UPDATE publications SET status = 'uploading' WHERE id = 'pub1'`).run();
    const adapters = createFakeAdapters({
      youtubeUpload: { uploadShort: async () => ({ youtubeVideoId: 'yt_fresh_77' }) },
    });

    const up = await executeUploadJob({
      db,
      adapters,
      payload: { publicationId: 'pub1', clipId: 'c1', clipVersionId: 'v1', channelId: 'ch1' },
    });
    assert.equal(up.ok, true);

    const submitJobs = db.listJobs().filter((j) => j.lane === 'submit_cr');
    assert.equal(submitJobs.length, 1);
    const subRow = db.db
      .prepare(`SELECT idempotency_key FROM submissions WHERE publication_id = 'pub1'`)
      .get() as { idempotency_key: string | null } | undefined;
    assert.ok(subRow?.idempotency_key);

    db.close();
  });
});
