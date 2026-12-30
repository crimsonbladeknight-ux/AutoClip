import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildYouTubeAuthUrl,
  classifyYouTubeError,
  exchangeCodeForTokens,
  fetchMyYouTubeChannel,
  generatePkcePair,
  GoogleYouTubeStatsAdapter,
  GoogleYouTubeUploadAdapter,
  YouTubeApiError,
} from './youtube.ts';
import { InMemorySecretStore } from '../infra/secrets.ts';

describe('YouTube adapter (OAuth PKCE, resumable upload, 50-ID stats batching)', () => {
  it('builds PKCE auth URL with offline consent and classifies quota vs transient vs permanent errors', () => {
    const pkce = generatePkcePair();
    assert.ok(pkce.codeVerifier.length >= 40);
    assert.ok(pkce.codeChallenge.length >= 40);

    const url = new URL(
      buildYouTubeAuthUrl({
        clientId: 'cid-123',
        redirectUri: 'http://127.0.0.1:4310/auth/youtube/callback',
        state: 'st-1',
        codeChallenge: pkce.codeChallenge,
      }),
    );
    assert.equal(url.searchParams.get('access_type'), 'offline');
    assert.equal(url.searchParams.get('prompt'), 'consent');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(url.searchParams.get('scope')?.includes('youtube.upload'));

    assert.equal(classifyYouTubeError(403, '{"error":{"errors":[{"reason":"quotaExceeded"}]}}'), 'quota_exhausted');
    assert.equal(classifyYouTubeError(429, 'rate limit'), 'transient');
    assert.equal(classifyYouTubeError(503, 'backend unavailable'), 'transient');
    assert.equal(classifyYouTubeError(401, 'invalid_grant'), 'permanent');
  });

  it('exchanges OAuth code and resolves YouTube Channel via channels.list(mine=true)', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const u = String(input);
      if (u.includes('oauth2.googleapis.com/token')) {
        return new Response(
          JSON.stringify({ access_token: 'at_1', refresh_token: 'rt_1', expires_in: 3600 }),
          { status: 200 },
        );
      }
      if (u.includes('/youtube/v3/channels')) {
        return new Response(
          JSON.stringify({ items: [{ id: 'UC_BRAND_1', snippet: { title: 'ClipVault Main' } }] }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected URL: ${u}`);
    };

    const tokens = await exchangeCodeForTokens({
      clientId: 'cid',
      clientSecret: 'csec',
      code: 'auth_code',
      redirectUri: 'http://127.0.0.1:4310/auth/youtube/callback',
      codeVerifier: 'verifier',
      fetchImpl: mockFetch,
    });
    assert.equal(tokens.refreshToken, 'rt_1');

    const ch = await fetchMyYouTubeChannel({ accessToken: tokens.accessToken, fetchImpl: mockFetch });
    assert.deepEqual(ch, { youtubeChannelId: 'UC_BRAND_1', name: 'ClipVault Main' });
  });

  it('uploads a Short via 2-step resumable videos.insert using stored refresh token and surfaces quota errors', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autoclip-yt-'));
    const mp4Path = path.join(tmpDir, 'short.mp4');
    await fs.writeFile(mp4Path, Buffer.from('fake-mp4-bytes'));

    const secrets = new InMemorySecretStore();
    await secrets.putToken('yt_refresh_UC1', 'stored_refresh_token');

    const calls: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const u = String(input);
      calls.push(`${init?.method ?? 'GET'} ${u}`);
      if (u.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'fresh_at', expires_in: 3600 }), { status: 200 });
      }
      if (u.includes('uploadType=resumable')) {
        return new Response('', {
          status: 200,
          headers: { location: 'https://upload.example/session/abc' },
        });
      }
      if (u === 'https://upload.example/session/abc') {
        return new Response(JSON.stringify({ id: 'yt_short_99' }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${u}`);
    };

    const adapter = new GoogleYouTubeUploadAdapter({
      clientId: 'cid',
      clientSecret: 'csec',
      secrets,
      fetchImpl: mockFetch,
    });

    const uploaded = await adapter.uploadShort({
      channelTokenRef: 'yt_refresh_UC1',
      videoPath: mp4Path,
      title: 'My Viral Short',
      description: '#ApexClips',
      privacyStatus: 'public',
    });
    assert.equal(uploaded.youtubeVideoId, 'yt_short_99');
    assert.equal(calls.length, 3);

    // Quota exhaustion surfaces typed YouTubeApiError('quota_exhausted')
    const quotaAdapter = new GoogleYouTubeUploadAdapter({
      clientId: 'cid',
      clientSecret: 'csec',
      secrets,
      fetchImpl: async (input) => {
        if (String(input).includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'fresh_at' }), { status: 200 });
        }
        return new Response('{"error":{"errors":[{"reason":"quotaExceeded"}]}}', { status: 403 });
      },
    });
    await assert.rejects(
      () =>
        quotaAdapter.uploadShort({
          channelTokenRef: 'yt_refresh_UC1',
          videoPath: mp4Path,
          title: 'Quota test',
          description: '',
          privacyStatus: 'public',
        }),
      (err: unknown) => err instanceof YouTubeApiError && err.errorKind === 'quota_exhausted',
    );

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('chunks videos.batchGetStats into batches of 50 video IDs', async () => {
    const requestedBatchSizes: number[] = [];
    const statsAdapter = new GoogleYouTubeStatsAdapter({
      getAccessToken: async () => 'at_stats',
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        const ids = (u.searchParams.get('id') ?? '').split(',').filter(Boolean);
        requestedBatchSizes.push(ids.length);
        return new Response(
          JSON.stringify({
            items: ids.map((id) => ({
              id,
              statistics: { viewCount: '100', likeCount: '10', commentCount: '2' },
            })),
          }),
          { status: 200 },
        );
      },
    });

    const ids = Array.from({ length: 105 }, (_, i) => `vid_${i}`);
    const results = await statsAdapter.batchGetStats(ids);
    assert.deepEqual(requestedBatchSizes, [50, 50, 5]);
    assert.equal(results.length, 105);
  });
});
