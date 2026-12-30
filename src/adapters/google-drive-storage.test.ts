import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GoogleDriveCloudStorageAdapter } from './google-drive-storage.ts';
import type { SecretStore } from '../infra/secrets.ts';

function createMemorySecrets(): SecretStore {
  const map = new Map<string, string>();
  return {
    async putToken(k: string, v: string) {
      map.set(k, v);
    },
    async getToken(k: string) {
      return map.get(k) ?? null;
    },
    async deleteToken(k: string) {
      map.delete(k);
    },
  };
}

describe('GoogleDriveCloudStorageAdapter (Google Drive cloud-only clip storage)', () => {
  it('completes PKCE OAuth, creates AutoClip folder, uploads MP4, deletes local file, and proxies Range streams', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autoclip-gdrive-'));
    const localMp4 = path.join(tmpDir, 'v1.mp4');
    await fs.writeFile(localMp4, Buffer.from('0123456789abcdef'));

    const secrets = createMemorySecrets();
    const adapter = new GoogleDriveCloudStorageAdapter({
      clientId: 'client-id.apps.googleusercontent.com',
      clientSecret: 'client-secret',
      secrets,
      deleteLocalAfterUpload: true,
      fetchImpl: async (url, init) => {
        const u = String(url);
        if (u.startsWith('https://oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({ access_token: 'ya29.test', refresh_token: '1//refresh', expires_in: 3600 }),
            { status: 200 },
          );
        }
        if (u.startsWith('https://www.googleapis.com/drive/v3/files?q=')) {
          return new Response(JSON.stringify({ files: [] }), { status: 200 });
        }
        if (u === 'https://www.googleapis.com/drive/v3/files?fields=id' && init?.method === 'POST') {
          return new Response(JSON.stringify({ id: 'folder_autoclip_1' }), { status: 200 });
        }
        if (u.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable')) {
          return new Response('', {
            status: 200,
            headers: { location: 'https://www.googleapis.com/upload/drive/v3/session/abc' },
          });
        }
        if (u === 'https://www.googleapis.com/upload/drive/v3/session/abc' && init?.method === 'PUT') {
          return new Response(JSON.stringify({ id: 'drive_file_999' }), { status: 200 });
        }
        if (u === 'https://www.googleapis.com/drive/v3/files/drive_file_999?alt=media') {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          assert.equal(headers.Range, 'bytes=0-3');
          return new Response('0123', {
            status: 206,
            headers: { 'Content-Range': 'bytes 0-3/16', 'Content-Type': 'video/mp4' },
          });
        }
        throw new Error(`Unexpected fetch: ${u}`);
      },
    });

    try {
      const { authUrl, state } = adapter.beginOAuth('http://127.0.0.1:4310/api/auth/google-drive/callback');
      assert.ok(authUrl.includes('drive.file'));
      const done = await adapter.completeOAuth({ code: 'auth-code', state });
      assert.equal(done.connected, true);
      assert.equal(done.folderId, 'folder_autoclip_1');

      const uploaded = await adapter.uploadClipFile({ localPath: localMp4, key: 'versions/c1/v1.mp4' });
      assert.equal(uploaded.key, 'drive_file_999');
      assert.equal(uploaded.url, 'https://drive.google.com/file/d/drive_file_999/view');
      assert.equal(uploaded.deletedLocal, true);

      // Local MP4 must be deleted immediately after Drive upload
      await assert.rejects(() => fs.stat(localMp4));

      // Verify Range stream proxy
      const streamRes = await adapter.fetchMediaStream('drive_file_999', 'bytes=0-3');
      assert.equal(streamRes.status, 206);
      assert.equal(await streamRes.text(), '0123');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
