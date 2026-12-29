import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildAudioDownloadArgs,
  buildSectionDownloadArgs,
} from '../adapters/yt-dlp.ts';
import { createFakeAdapters } from '../infra/adapters.ts';
import { createAutoClipServer } from '../server/index.ts';

test('yt-dlp arg builders enforce --js-runtimes node, audio-only Phase 1, and padded stream-copy Phase 2', () => {
  const audioArgs = buildAudioDownloadArgs('https://youtu.be/abc', 'C:/tmp/a.m4a');
  assert.ok(audioArgs.includes('--js-runtimes'));
  assert.ok(audioArgs.includes('node'));
  assert.ok(audioArgs.includes('bestaudio/best'));

  const secArgs = buildSectionDownloadArgs('https://youtu.be/abc', 65, 100, 'C:/tmp/s.mp4', 5);
  assert.ok(secArgs.includes('--download-sections'));
  assert.ok(secArgs.includes('*01:00-01:45'));
  assert.ok(!secArgs.includes('--force-keyframes-at-cuts'), 'must avoid slow forced re-encode');
});

test('Clip generation pipeline runs 3x2 durable jobs, enforces two-layer dedup, supports render_failed retry, and serves Range MP4', async () => {
  const tmpMedia = fs.mkdtempSync(path.join(os.tmpdir(), 'autoclip-media-'));
  let failFirstRender = true;
  let llmCandidates = [
    { startMs: 10_000, endMs: 40_000, hook: 'Hook 1', transcript: 'compounding daily clips beats one viral hit every time' },
    // Overlapping > 30% with candidate 1 -> MUST be blocked
    { startMs: 20_000, endMs: 50_000, hook: 'Overlap dup', transcript: 'completely different words here' },
    // Transcript similarity > 0.75 with candidate 1 -> MUST be blocked
    { startMs: 90_000, endMs: 120_000, hook: 'Text dup', transcript: 'compounding daily clips beats one viral hit every time' },
    // Violates minSec (15s) -> MUST be blocked
    { startMs: 150_000, endMs: 155_000, hook: 'Too short', transcript: 'short snippet' },
    // Empty transcript #1 & #2 -> must NOT falsely collide with each other
    { startMs: 200_000, endMs: 225_000, hook: 'Visual clip A', transcript: '' },
    { startMs: 260_000, endMs: 285_000, hook: 'Visual clip B', transcript: '' },
  ];

  const adapters = createFakeAdapters({
    mediaDownloader: {
      downloadAudio: async (_url, outPath) => {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, 'fake-audio');
        return { durationSec: 360 };
      },
      downloadSection: async (_url, _s, _e, outPath) => {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, 'fake-section');
      },
    },
    transcriber: {
      transcribeAudio: async () => ({
        words: [{ word: 'compounding', startSec: 10, endSec: 11 }],
      }),
    },
    llmSelector: {
      extractRules: async () => ({ minSec: 15, maxSec: 60, requiredHashtags: [] }),
      selectClips: async () => llmCandidates,
      patchRecipe: async ({ currentRecipeJson }) => ({
        patchedRecipeJson: currentRecipeJson,
        changeSummary: 'ok',
      }),
    },
    clipRenderer: {
      renderVersion: async ({ outPath }) => {
        if (failFirstRender) {
          failFirstRender = false;
          throw new Error('NVENC transient failure');
        }
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, Buffer.from('0123456789MP4_FAKE_PAYLOAD_BYTES'));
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
    // Seed Bounty + Source Asset via REST
    const { id: bountyId } = (await (
      await fetch(`${app.url}/api/bounties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Pipeline Bounty',
          rules: { minSec: 15, maxSec: 60, requiredHashtags: [] },
        }),
      })
    ).json()) as { id: string };

    const { id: sourceAssetId } = (await (
      await fetch(`${app.url}/api/bounties/${bountyId}/source-assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceUrl: 'https://youtube.com/watch?v=test123' }),
      })
    ).json()) as { id: string };

    // Trigger Generate Clips (3 Clips × 2 Versions)
    const genRes = await fetch(`${app.url}/api/bounties/${bountyId}/generate-clips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceAssetId, clipCount: 3, versionsPerClip: 2 }),
    });
    assert.equal(genRes.status, 202);

    // Drain durable worker lanes deterministically: download -> transcribe -> llm_select -> 6 renders
    await app.worker.drain();

    const state = (await (await fetch(`${app.url}/api/state`)).json()) as {
      clips: Array<{ id: string }>;
      clipVersions: Array<{ id: string; status: string; error_message: string | null }>;
    };

    // Exactly 3 valid Clips accepted (Hook 1 + Visual clip A + Visual clip B) × 2 versions = 6
    assert.equal(state.clips.length, 3);
    assert.equal(state.clipVersions.length, 6);

    const failedVer = state.clipVersions.find((v) => v.status === 'render_failed');
    assert.ok(failedVer, 'first render should capture render_failed');
    assert.match(failedVer.error_message ?? '', /NVENC/);

    // One-click retry-render on the failed version succeeds without regenerating the batch
    const retryRes = await fetch(`${app.url}/api/clip-versions/${failedVer.id}/retry-render`, {
      method: 'POST',
    });
    assert.equal(retryRes.status, 202);
    await app.worker.drain();

    const stateAfterRetry = (await (await fetch(`${app.url}/api/state`)).json()) as {
      clipVersions: Array<{ id: string; status: string }>;
    };
    const retried = stateAfterRetry.clipVersions.find((v) => v.id === failedVer.id)!;
    assert.equal(retried.status, 'pending_approval');

    // Verify HTTP Range-request MP4 streaming (206 Partial Content)
    const rangeRes = await fetch(`${app.url}/media/versions/${retried.id}`, {
      headers: { Range: 'bytes=0-9' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-type'), 'video/mp4');
    assert.match(rangeRes.headers.get('content-range') ?? '', /^bytes 0-9\/\d+$/);
    assert.equal(await rangeRes.text(), '0123456789');

    // Unlock dedup on Clip 1 and verify unlock endpoint succeeds
    const unlockRes = await fetch(`${app.url}/api/clips/${state.clips[0].id}/unlock-dedup`, {
      method: 'POST',
    });
    assert.equal(unlockRes.status, 200);
  } finally {
    await app.close();
    fs.rmSync(tmpMedia, { recursive: true, force: true });
  }
});
