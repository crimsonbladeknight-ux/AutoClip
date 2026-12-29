import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAutoClipServer } from './index.ts';
import { createFakeAdapters } from '../infra/adapters.ts';
import { loadStaticEnv, WindowsDpapiSecretStore } from '../infra/secrets.ts';
import { MIN_FREE_DISK_BYTES } from '../infra/quota-and-jobs.ts';

test('Windows DPAPI secret store round-trips refresh tokens encrypted on disk and loadStaticEnv parses .env', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'autoclip-sec-'));
  try {
    const envPath = path.join(tmpDir, '.env');
    fs.writeFileSync(
      envPath,
      `YOUTUBE_CLIENT_ID='cid_123'\nYOUTUBE_CLIENT_SECRET='csec_456'\nGEMINI_API_KEY='gem_789'\n`,
      'utf8',
    );
    const env = loadStaticEnv(envPath, {});
    assert.equal(env.youtubeClientId, 'cid_123');
    assert.equal(env.youtubeClientSecret, 'csec_456');
    assert.equal(env.geminiApiKey, 'gem_789');

    if (process.platform === 'win32') {
      const store = new WindowsDpapiSecretStore(path.join(tmpDir, 'tokens'));
      const secret = '1//0g_test_refresh_token_secret_value';
      await store.putToken('yt_channel_main', secret);

      const rawBytes = fs.readFileSync(path.join(tmpDir, 'tokens', 'yt_channel_main.dpapi'));
      assert.ok(!rawBytes.toString('utf8').includes(secret), 'Token file must NOT contain plaintext');

      const restored = await store.getToken('yt_channel_main');
      assert.equal(restored, secret);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AutoClip server persists real state in SQLite, runs worker jobs, enforces disk guard, and streams SSE events', async () => {
  let freeBytes = MIN_FREE_DISK_BYTES + 10_000_000;
  const adapters = createFakeAdapters({
    disk: { freeBytes: async () => freeBytes },
  });

  const app = await createAutoClipServer({
    dbPath: ':memory:',
    port: 0,
    adapters,
    autoStartWorker: false,
  });

  try {
    let executed = false;
    app.worker.registerHandler('submit_cr', async () => {
      executed = true;
    });

    // 1. Health endpoint
    const healthRes = await fetch(`${app.url}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; foreignKeys: boolean; diskPaused: boolean };
    assert.equal(health.ok, true);
    assert.equal(health.foreignKeys, true);
    assert.equal(health.diskPaused, false);

    // 2. Open SSE stream before mutations
    const sseController = new AbortController();
    const sseRes = await fetch(`${app.url}/api/events`, { signal: sseController.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';

    const readUntil = async (needle: string) => {
      const deadline = Date.now() + 3000;
      while (!sseBuffer.includes(needle)) {
        if (Date.now() > deadline) throw new Error(`Timed out waiting for SSE "${needle}". Got:\n${sseBuffer}`);
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
      }
    };

    await readUntil('event: connected');

    // 3. Create a real Bounty via REST and verify /api/state reflects it (no hardcoded data)
    const createRes = await fetch(`${app.url}/api/bounties`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Live SQLite Bounty', cpmCents: 200 }),
    });
    assert.equal(createRes.status, 201);
    await readUntil('bounty.created');

    const stateRes = await fetch(`${app.url}/api/state`);
    const state = (await stateRes.json()) as { bounties: Array<{ name: string }> };
    assert.equal(state.bounties.length, 1);
    assert.equal(state.bounties[0].name, 'Live SQLite Bounty');

    // 4. Enqueue job, tick worker, and verify SSE receives job.completed
    const jobRes = await fetch(`${app.url}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lane: 'submit_cr', payload: { pubId: 'p1' } }),
    });
    assert.equal(jobRes.status, 201);

    await app.worker.tick();
    await readUntil('event: job.completed');
    assert.equal(executed, true);

    // 5. Drop free disk below 5 GB and confirm health reports diskPaused
    freeBytes = MIN_FREE_DISK_BYTES - 1024;
    const lowHealth = (await (await fetch(`${app.url}/api/health`)).json()) as { diskPaused: boolean };
    assert.equal(lowHealth.diskPaused, true);

    sseController.abort();
  } finally {
    await app.close();
  }
});
