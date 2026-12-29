import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFakeAdapters } from '../infra/adapters.ts';
import { createAutoClipServer } from '../server/index.ts';
import { mediaPaths } from '../infra/schema.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

test('Ticket 08: Viewer-comment synthesis respects quota, rejects drafts, and queues pending_approval revision', async () => {
  const tmpMedia = fs.mkdtempSync(path.join(os.tmpdir(), 'autoclip-t08-yt-'));
  const nowMs = Date.parse('2026-12-29T12:00:00Z');

  const adapters = createFakeAdapters({
    clock: { nowMs: () => nowMs },
    mediaDownloader: {
      downloadAudio: async () => ({ durationSec: 120 }),
      downloadSection: async (_url, _s, _e, outPath) => {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, 'section');
      },
    },
    youtubeStats: {
      batchGetStats: async () => [],
      listComments: async () => [
        { author: 'viewer1', text: 'Audio dips at 0:04, boost voice gain!', likeCount: 42 },
        { author: 'viewer2', text: 'Make the opening hook faster', likeCount: 19 },
      ],
    },
    llmSelector: {
      extractRules: async () => ({ minSec: 15, maxSec: 60, requiredHashtags: [] }),
      selectClips: async () => [],
      patchRecipe: async ({ currentRecipeJson, comments }) => {
        const prev = JSON.parse(currentRecipeJson) as Record<string, unknown>;
        return {
          patchedRecipeJson: JSON.stringify({ ...prev, hook: 'Faster hook + boosted audio' }),
          changeSummary: `Applied ${comments.length} viewer comments`,
        };
      },
    },
    clipRenderer: {
      renderVersion: async ({ outPath }) => {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, 'rendered-mp4');
      },
    },
  });

  const app = await createAutoClipServer({
    dbPath: ':memory:',
    mediaRoot: tmpMedia,
    port: 0,
    adapters,
    autoStartWorker: false,
  });

  try {
    const nowIso = new Date(nowMs).toISOString();
    app.db.upsertBounty({
      id: 'b1',
      name: 'Comment Bounty',
      status: 'active',
      type: 'cpm',
      rulesJson: JSON.stringify({ minSec: 15, maxSec: 60, requiredHashtags: [] }),
      updatedAt: nowIso,
    });
    app.db.insertSourceAsset({ id: 'src1', bountyId: 'b1', sourceUrl: 'https://youtu.be/src', createdAt: nowIso });
    app.db.upsertChannel({ id: 'ch1', youtubeChannelId: 'UC_1', name: 'Main', linkedToContentRewards: true, tokenRef: 't1', createdAt: nowIso });
    app.db.insertClip({ id: 'clip1', bountyId: 'b1', sourceAssetId: 'src1', startMs: 1000, endMs: 31000, transcript: 'hello', status: 'published', createdAt: nowIso });
    app.db.insertClipVersion({
      id: 'clip1_v1',
      clipId: 'clip1',
      versionNumber: 1,
      parentVersionId: null,
      kind: 'initial',
      status: 'published',
      recipeJson: JSON.stringify({ startMs: 1000, endMs: 31000, hook: 'Orig', preset: 'bold-pop' }),
      changeSummary: 'init',
      createdAt: nowIso,
    });
    app.db.insertPublication({
      id: 'pub_live',
      bountyId: 'b1',
      clipId: 'clip1',
      clipVersionId: 'clip1_v1',
      channelId: 'ch1',
      status: 'published',
      youtubeVideoId: 'yt_live_1',
      publishedAt: nowIso,
    });
    app.db.insertPublication({
      id: 'pub_draft',
      bountyId: 'b1',
      clipId: 'clip1',
      clipVersionId: 'clip1_v1',
      channelId: 'ch1',
      status: 'exported_for_draft',
      youtubeVideoId: null,
      publishedAt: nowIso,
    });

    // 1. Draft publication (youtubeVideoId = null) MUST be rejected
    const draftRes = await fetch(`${app.url}/api/publications/pub_draft/synthesize-comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(draftRes.status, 400);

    // 2. Live publication synthesizes viewer_comment_revision -> drains to pending_approval (never auto-uploads)
    const liveRes = await fetch(`${app.url}/api/publications/pub_live/synthesize-comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maxPages: 2 }),
    });
    assert.equal(liveRes.status, 202);
    const body = (await liveRes.json()) as { clipVersionId: string; commentsFetched: number };
    assert.equal(body.commentsFetched, 2);

    await app.worker.drain();

    const state = (await (await fetch(`${app.url}/api/state`)).json()) as {
      clipVersions: Array<{ id: string; kind: string; status: string }>;
      quota: Record<string, number>;
    };
    const v2 = state.clipVersions.find((v) => v.id === body.clipVersionId)!;
    assert.equal(v2.kind, 'viewer_comment_revision');
    assert.equal(v2.status, 'pending_approval', 'must await approval, never auto-upload');
    assert.equal(state.quota.yt_comment_sync, 2);
    assert.equal(state.quota.yt_shared_data, 2);
  } finally {
    await app.close();
    fs.rmSync(tmpMedia, { recursive: true, force: true });
  }
});

test('Ticket 08: Disk retention cleanup prunes expired MP4s & raw videos while preserving Clip Recipes and transcripts', async () => {
  const tmpMedia = fs.mkdtempSync(path.join(os.tmpdir(), 'autoclip-t08-disk-'));
  const nowMs = Date.parse('2026-12-29T12:00:00Z');
  const paths = mediaPaths(tmpMedia);

  const adapters = createFakeAdapters({ clock: { nowMs: () => nowMs } });
  const app = await createAutoClipServer({
    dbPath: ':memory:',
    mediaRoot: tmpMedia,
    port: 0,
    adapters,
    autoStartWorker: false,
  });

  try {
    const old8d = new Date(nowMs - 8 * DAY_MS).toISOString();
    const old31d = new Date(nowMs - 31 * DAY_MS).toISOString();
    const old15d = new Date(nowMs - 15 * DAY_MS).toISOString();
    const fresh2d = new Date(nowMs - 2 * DAY_MS).toISOString();

    const rawExpired = path.join(tmpMedia, 'raw-expired.mp4');
    const transcriptKeep = paths.sourceTranscript('src_arch');
    const verUnselectedExpired = paths.versionVideo('c1', 'v_unsel');
    const verPublishedExpired = paths.versionVideo('c1', 'v_pub_old');
    const verFreshKeep = paths.versionVideo('c1', 'v_fresh');
    const draftExpired = paths.draftExport('pub_draft_old');

    for (const p of [rawExpired, transcriptKeep, verUnselectedExpired, verPublishedExpired, verFreshKeep, draftExpired]) {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, 'x'.repeat(128));
    }

    app.db.upsertBounty({
      id: 'b_arch',
      name: 'Archived Bounty',
      status: 'archived',
      type: 'cpm',
      rulesJson: '{}',
      updatedAt: old8d,
    });
    app.db.insertSourceAsset({
      id: 'src_arch',
      bountyId: 'b_arch',
      localVideoPath: rawExpired,
      transcriptPath: transcriptKeep,
      createdAt: old8d,
    });
    app.db.upsertChannel({ id: 'ch1', youtubeChannelId: 'UC_1', name: 'Main', linkedToContentRewards: true, tokenRef: 't1', createdAt: old31d });
    app.db.insertClip({ id: 'c1', bountyId: 'b_arch', sourceAssetId: 'src_arch', startMs: 0, endMs: 20000, transcript: 'keep me', status: 'published', createdAt: old31d });

    app.db.insertClipVersion({ id: 'v_unsel', clipId: 'c1', versionNumber: 1, parentVersionId: null, kind: 'initial', status: 'rejected', recipeJson: '{"keep":true}', changeSummary: 'old', videoPath: verUnselectedExpired, createdAt: old8d });
    app.db.insertClipVersion({ id: 'v_pub_old', clipId: 'c1', versionNumber: 2, parentVersionId: null, kind: 'initial', status: 'published', recipeJson: '{"keep":true}', changeSummary: 'old pub', videoPath: verPublishedExpired, createdAt: old31d });
    app.db.insertClipVersion({ id: 'v_fresh', clipId: 'c1', versionNumber: 3, parentVersionId: null, kind: 'initial', status: 'pending_approval', recipeJson: '{"keep":true}', changeSummary: 'fresh', videoPath: verFreshKeep, createdAt: fresh2d });

    app.db.insertPublication({
      id: 'pub_draft_old',
      bountyId: 'b_arch',
      clipId: 'c1',
      clipVersionId: 'v_pub_old',
      channelId: 'ch1',
      status: 'exported_for_draft',
      publishedAt: old15d,
    });

    const res = await fetch(`${app.url}/api/retention/cleanup`, { method: 'POST' });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { deletedCount: number; freedBytes: number };
    assert.equal(body.deletedCount, 4);
    assert.equal(body.freedBytes, 4 * 128);

    // Expired files deleted; fresh MP4 and transcript.json preserved; Clip Recipes still in SQLite!
    assert.equal(fs.existsSync(rawExpired), false);
    assert.equal(fs.existsSync(verUnselectedExpired), false);
    assert.equal(fs.existsSync(verPublishedExpired), false);
    assert.equal(fs.existsSync(draftExpired), false);
    assert.equal(fs.existsSync(verFreshKeep), true);
    assert.equal(fs.existsSync(transcriptKeep), true);

    const recipeRow = app.db.db.prepare(`SELECT recipe_json FROM clip_versions WHERE id = 'v_pub_old'`).get() as { recipe_json: string };
    assert.equal(recipeRow.recipe_json, '{"keep":true}');
  } finally {
    await app.close();
    fs.rmSync(tmpMedia, { recursive: true, force: true });
  }
});
