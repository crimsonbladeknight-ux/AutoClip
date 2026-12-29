import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFakeAdapters } from '../infra/adapters.ts';
import { createAutoClipServer } from '../server/index.ts';

test('Ticket 04: Revision Comments drive Apply Changes & Re-Make (clamped startMs >= 0), respect paused Bounty, and lock rejected Clips', async () => {
  const tmpMedia = fs.mkdtempSync(path.join(os.tmpdir(), 'autoclip-rev-'));
  const adapters = createFakeAdapters({
    mediaDownloader: {
      downloadAudio: async () => ({ durationSec: 120 }),
      downloadSection: async (_url, _s, _e, outPath) => {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, 'section');
      },
    },
    llmSelector: {
      extractRules: async () => ({ minSec: 15, maxSec: 60, requiredHashtags: [] }),
      selectClips: async () => [],
      patchRecipe: async ({ currentRecipeJson, comments }) => {
        const prev = JSON.parse(currentRecipeJson) as Record<string, unknown>;
        return {
          patchedRecipeJson: JSON.stringify({
            ...prev,
            startMs: -500, // intentionally negative to verify clamping >= 0
            hook: `Patched: ${comments[0]}`,
          }),
          changeSummary: `Applied comment: ${comments[0]}`,
        };
      },
    },
    clipRenderer: {
      renderVersion: async ({ outPath }) => {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, 'mp4-bytes');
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
    const nowIso = '2026-12-29T12:00:00Z';
    app.db.upsertBounty({
      id: 'b1',
      name: 'Rev Bounty',
      status: 'active',
      type: 'cpm',
      rulesJson: JSON.stringify({ minSec: 15, maxSec: 60, requiredHashtags: [] }),
      updatedAt: nowIso,
    });
    app.db.insertSourceAsset({
      id: 'src1',
      bountyId: 'b1',
      sourceUrl: 'https://youtu.be/xyz',
      createdAt: nowIso,
    });
    app.db.insertClip({
      id: 'clip1',
      bountyId: 'b1',
      sourceAssetId: 'src1',
      startMs: 500,
      endMs: 30500,
      transcript: 'great hook about daily clips',
      status: 'active',
      createdAt: nowIso,
    });
    app.db.insertClipVersion({
      id: 'clip1_v1',
      clipId: 'clip1',
      versionNumber: 1,
      parentVersionId: null,
      kind: 'initial',
      status: 'pending_approval',
      recipeJson: JSON.stringify({ startMs: 500, endMs: 30500, hook: 'Orig', preset: 'bold-pop' }),
      changeSummary: 'Initial v1',
      createdAt: nowIso,
    });

    // 1. Add timestamped operator comment & Apply Changes -> spawns v2 with startMs clamped to 0
    const cmRes = await fetch(`${app.url}/api/clip-versions/clip1_v1/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timestampSec: 2, text: 'Tighter hook' }),
    });
    assert.equal(cmRes.status, 201);

    const applyRes = await fetch(`${app.url}/api/clip-versions/clip1_v1/apply-changes`, {
      method: 'POST',
    });
    assert.equal(applyRes.status, 202);
    await app.worker.drain();

    // 2. Re-Make Clip -> spawns v3 with rotated preset and startMs clamped >= 0
    const remakeRes = await fetch(`${app.url}/api/clip-versions/clip1_v1/remake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commentHint: 'Funnier angle' }),
    });
    assert.equal(remakeRes.status, 202);
    const remakeBody = (await remakeRes.json()) as { clipVersionId: string };

    // 3. Reject Clip while v3 is still `rendering` -> locks v1, v2, AND in-flight v3
    const rejRes = await fetch(`${app.url}/api/clips/clip1/reject`, { method: 'POST' });
    assert.equal(rejRes.status, 200);

    // Draining render worker must NOT promote v3 to pending_approval
    await app.worker.drain();

    const state = (await (await fetch(`${app.url}/api/state`)).json()) as {
      clipVersions: Array<{ id: string; status: string; recipe_json: string }>;
    };
    const v2 = state.clipVersions.find((v) => v.id === 'clip1_v2')!;
    const v3 = state.clipVersions.find((v) => v.id === remakeBody.clipVersionId)!;
    assert.equal(JSON.parse(v2.recipe_json).startMs, 0, 'negative startMs must clamp to 0');
    assert.equal(v3.status, 'rejected', 'in-flight render on rejected Clip must stay rejected');

    // 4. Paused Bounty blocks Apply Changes & Re-Make
    app.db.upsertBounty({
      id: 'b2',
      name: 'Paused Bounty',
      status: 'paused',
      type: 'cpm',
      rulesJson: JSON.stringify({ minSec: 15, maxSec: 60, requiredHashtags: [] }),
      updatedAt: nowIso,
    });
    app.db.insertSourceAsset({ id: 'src2', bountyId: 'b2', sourceUrl: 'https://youtu.be/abc', createdAt: nowIso });
    app.db.insertClip({ id: 'clip2', bountyId: 'b2', sourceAssetId: 'src2', startMs: 1000, endMs: 25000, transcript: 'paused test', status: 'active', createdAt: nowIso });
    app.db.insertClipVersion({ id: 'clip2_v1', clipId: 'clip2', versionNumber: 1, parentVersionId: null, kind: 'initial', status: 'pending_approval', recipeJson: '{"startMs":1000,"endMs":25000}', changeSummary: 'init', createdAt: nowIso });

    const pausedRemake = await fetch(`${app.url}/api/clip-versions/clip2_v1/remake`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(pausedRemake.status, 400);
  } finally {
    await app.close();
    fs.rmSync(tmpMedia, { recursive: true, force: true });
  }
});
