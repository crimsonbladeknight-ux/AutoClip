import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { AutoClipDb } from '../infra/db.ts';
import { createFakeAdapters } from '../infra/adapters.ts';
import { WorkerRunner } from '../worker/runner.ts';
import {
  approveAndQueuePublish,
  evaluatePreUploadGuards,
  executeUploadJob,
} from './publish-service.ts';
import { createPublishRouteHandler } from '../server/routes-publish.ts';
import { YouTubeApiError } from '../adapters/youtube.ts';

function seedFixture(db: AutoClipDb, opts?: { bountyStatus?: 'active' | 'paused'; prePostReview?: boolean }) {
  const now = '2026-12-29T12:00:00.000Z';
  db.upsertBounty({
    id: 'b1',
    name: 'Apex Podcast Clips',
    status: opts?.bountyStatus ?? 'active',
    type: 'cpm',
    prePostReview: opts?.prePostReview ?? false,
    cpmCents: 250,
    rulesJson: JSON.stringify({ minSec: 15, maxSec: 60, requiredHashtags: ['#ApexClips'] }),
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
  db.upsertChannel({
    id: 'ch2',
    youtubeChannelId: 'UC2',
    name: 'Unlinked Alt',
    linkedToContentRewards: false,
    tokenRef: 'yt_refresh_UC2',
    createdAt: now,
  });
  db.insertClip({
    id: 'c1',
    bountyId: 'b1',
    sourceAssetId: 'sa1',
    startMs: 10000,
    endMs: 40000,
    transcript: 'ninety percent of saas onboarding fails in twelve seconds',
    status: 'active',
    createdAt: now,
  });
  db.insertClipVersion({
    id: 'v1',
    clipId: 'c1',
    versionNumber: 1,
    parentVersionId: null,
    kind: 'initial',
    status: 'pending_approval',
    recipeJson: JSON.stringify({ hook: '90% OF ONBOARDING FAILS' }),
    changeSummary: 'Initial v1',
    createdAt: now,
  });
}

describe('Ticket 05: Pre-upload guards, MP4 draft export, quota-safe upload & OAuth routes', () => {
  it('enforces inactive Bounty hard-block, same-Channel hard-block, upload_failed retry, unlinked override, and cross-Channel near-duplicate warning', () => {
    const db = new AutoClipDb(':memory:');
    seedFixture(db, { bountyStatus: 'paused' });

    const pausedGuard = evaluatePreUploadGuards(db, { clipId: 'c1', clipVersionId: 'v1', channelId: 'ch1' });
    assert.equal(pausedGuard.ok, false);
    assert.equal(pausedGuard.hardBlockCode, 'bounty_inactive');

    // Activate bounty
    db.db.prepare(`UPDATE bounties SET status = 'active' WHERE id = 'b1'`).run();

    // Failed upload on ch1 MUST NOT block retry on ch1
    db.insertPublication({
      id: 'pub_failed',
      bountyId: 'b1',
      clipId: 'c1',
      clipVersionId: 'v1',
      channelId: 'ch1',
      status: 'upload_failed',
    });
    const retryGuard = evaluatePreUploadGuards(db, { clipId: 'c1', clipVersionId: 'v1', channelId: 'ch1' });
    assert.equal(retryGuard.ok, true);

    // Published on ch1 MUST hard-block ch1
    db.insertPublication({
      id: 'pub_live',
      bountyId: 'b1',
      clipId: 'c1',
      clipVersionId: 'v1',
      channelId: 'ch1',
      status: 'published',
      youtubeVideoId: 'yt_live_1',
    });
    const sameChDup = evaluatePreUploadGuards(db, { clipId: 'c1', clipVersionId: 'v1', channelId: 'ch1' });
    assert.equal(sameChDup.ok, false);
    assert.equal(sameChDup.hardBlockCode, 'same_channel_duplicate');

    // Unlinked + cross-Channel on ch2 requires both confirmations
    const crossUnconfirmed = evaluatePreUploadGuards(db, { clipId: 'c1', clipVersionId: 'v1', channelId: 'ch2' });
    assert.equal(crossUnconfirmed.ok, false);
    assert.deepEqual(
      crossUnconfirmed.warnings.map((w) => w.code).sort(),
      ['cross_channel_duplicate', 'unlinked_channel'],
    );

    const crossConfirmed = evaluatePreUploadGuards(db, {
      clipId: 'c1',
      clipVersionId: 'v1',
      channelId: 'ch2',
      confirmCrossChannel: true,
      overrideUnlinked: true,
    });
    assert.equal(crossConfirmed.ok, true);

    // Near-duplicate sibling Clip from same Source Asset warns on cross-Channel
    db.insertClip({
      id: 'c2',
      bountyId: 'b1',
      sourceAssetId: 'sa1',
      startMs: 50000,
      endMs: 80000,
      transcript: 'ninety percent of saas onboarding fails in twelve seconds today',
      status: 'active',
      createdAt: '2026-12-29T12:01:00.000Z',
    });
    db.insertClipVersion({
      id: 'c2_v1',
      clipId: 'c2',
      versionNumber: 1,
      parentVersionId: null,
      kind: 'initial',
      status: 'pending_approval',
      recipeJson: JSON.stringify({ hook: 'Near dup' }),
      changeSummary: 'init',
      createdAt: '2026-12-29T12:01:00.000Z',
    });
    const nearDup = evaluatePreUploadGuards(db, {
      clipId: 'c2',
      clipVersionId: 'c2_v1',
      channelId: 'ch2',
      overrideUnlinked: true,
    });
    assert.equal(nearDup.ok, false);
    assert.ok(nearDup.warnings.some((w) => w.code === 'cross_channel_near_duplicate'));

    db.close();
  });

  it('branches Pre-post Review Bounties to MP4 draft export without calling YouTube upload', async () => {
    const db = new AutoClipDb(':memory:');
    seedFixture(db, { prePostReview: true });
    let uploadCalls = 0;
    const adapters = createFakeAdapters({
      youtubeUpload: {
        uploadShort: async () => {
          uploadCalls += 1;
          return { youtubeVideoId: 'should_not_run' };
        },
      },
    });
    const mediaRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'autoclip-draft-'));

    const res = await approveAndQueuePublish({
      db,
      adapters,
      mediaRoot,
      input: { clipId: 'c1', clipVersionId: 'v1', channelId: 'ch1' },
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.mode, 'export_draft');
      assert.ok(res.exportPath);
      const stat = await fs.stat(res.exportPath!);
      assert.ok(stat.isFile());
    }
    assert.equal(uploadCalls, 0);

    await fs.rm(mediaRoot, { recursive: true, force: true });
    db.close();
  });

  it('executes upload job, updates statuses on success/failure, and enforces 95/100 daily YouTube upload cap', async () => {
    const db = new AutoClipDb(':memory:');
    seedFixture(db);
    const adapters = createFakeAdapters({
      youtubeUpload: {
        uploadShort: async () => ({ youtubeVideoId: 'yt_uploaded_1' }),
      },
    });
    const mediaRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'autoclip-up-'));

    const queued = await approveAndQueuePublish({
      db,
      adapters,
      mediaRoot,
      input: { clipId: 'c1', clipVersionId: 'v1', channelId: 'ch1' },
    });
    assert.equal(queued.ok, true);
    if (!queued.ok) throw new Error('expected ok');

    const execOk = await executeUploadJob({
      db,
      adapters,
      payload: { publicationId: queued.publicationId, clipId: 'c1', clipVersionId: 'v1', channelId: 'ch1' },
    });
    assert.deepEqual(execOk, { ok: true, youtubeVideoId: 'yt_uploaded_1' });

    // Fill remaining 94 units to hit the 95/100 cap
    const nowMs = adapters.clock.nowMs();
    assert.equal(db.tryConsumeQuota('yt_videos_insert', nowMs, 94), true);

    const quotaBlocked = await executeUploadJob({
      db,
      adapters,
      payload: { publicationId: queued.publicationId, clipId: 'c1', clipVersionId: 'v1', channelId: 'ch1' },
    });
    assert.equal(quotaBlocked.ok, false);
    if (!quotaBlocked.ok) assert.equal(quotaBlocked.errorKind, 'quota_exhausted');

    // Transient failure marks upload_failed so same-Channel retry works
    const failingAdapters = createFakeAdapters({
      clock: { nowMs: () => nowMs + 86_400_000 }, // next PT day
      youtubeUpload: {
        uploadShort: async () => {
          throw new YouTubeApiError('503 temporary', 503, 'transient');
        },
      },
    });
    const failRes = await executeUploadJob({
      db,
      adapters: failingAdapters,
      payload: { publicationId: queued.publicationId, clipId: 'c1', clipVersionId: 'v1', channelId: 'ch1' },
    });
    assert.equal(failRes.ok, false);
    if (!failRes.ok) assert.equal(failRes.errorKind, 'transient');

    const pubRow = db.db.prepare(`SELECT status FROM publications WHERE id = ?`).get(queued.publicationId) as { status: string };
    assert.equal(pubRow.status, 'upload_failed');

    await fs.rm(mediaRoot, { recursive: true, force: true });
    db.close();
  });

  it('connects a YouTube Channel via OAuth PKCE start + callback routes and stores encrypted token', async () => {
    const db = new AutoClipDb(':memory:');
    const adapters = createFakeAdapters();
    const mediaRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'autoclip-rt-'));
    const worker = new WorkerRunner({ db, adapters, mediaRoot });

    const handler = createPublishRouteHandler({
      db,
      adapters,
      worker,
      envConfig: { youtubeClientId: 'cid-1', youtubeClientSecret: 'csec-1', geminiApiKey: '' },
      mediaRoot,
      publicOrigin: 'http://127.0.0.1:4310',
      fetchImpl: async (input) => {
        if (String(input).includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'at_cb', refresh_token: 'rt_secret_cb', expires_in: 3600 }), { status: 200 });
        }
        return new Response(JSON.stringify({ items: [{ id: 'UC_NEW_CH', snippet: { title: 'Brand Shorts' } }] }), { status: 200 });
      },
    });

    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      handler(req, res, u).then((handled) => {
        if (!handled) {
          res.writeHead(404);
          res.end();
        }
      });
    });
    const listenReady = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', () => listenReady.resolve());
    await listenReady.promise;
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('expected port');
    const origin = `http://127.0.0.1:${addr.port}`;

    const startRes = await fetch(`${origin}/api/auth/youtube/start`, { method: 'POST' });
    assert.equal(startRes.status, 200);
    const startJson = (await startRes.json()) as { state: string; authUrl: string };
    assert.ok(startJson.authUrl.includes('accounts.google.com'));

    const cbRes = await fetch(`${origin}/auth/youtube/callback?code=my_code&state=${startJson.state}`);
    assert.equal(cbRes.status, 200);
    const html = await cbRes.text();
    assert.ok(html.includes('Brand Shorts'));

    assert.equal(await adapters.secrets.getToken('yt_refresh_UC_NEW_CH'), 'rt_secret_cb');
    const chRow = db.db.prepare(`SELECT name, token_ref FROM channels WHERE youtube_channel_id = 'UC_NEW_CH'`).get() as {
      name: string;
      token_ref: string;
    };
    assert.equal(chRow.name, 'Brand Shorts');
    assert.equal(chRow.token_ref, 'yt_refresh_UC_NEW_CH');

    const closeDone = Promise.withResolvers<void>();
    server.close(() => closeDone.resolve());
    await closeDone.promise;
    await fs.rm(mediaRoot, { recursive: true, force: true });
    db.close();
  });
});
