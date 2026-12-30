import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CloudMediaStorageAdapter } from '../infra/schema.ts';
import type { SecretStore } from '../infra/secrets.ts';

export interface GoogleDriveStorageOptions {
  clientId: string;
  clientSecret: string;
  secrets: SecretStore;
  tokenRef?: string;
  folderId?: string;
  folderName?: string;
  deleteLocalAfterUpload?: boolean;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}

interface StoredDriveToken {
  refreshToken: string;
  accessToken?: string;
  expiresAtMs?: number;
  folderId?: string;
  email?: string;
}

interface PendingPkce {
  codeVerifier: string;
  redirectUri: string;
  createdAtMs: number;
}

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Zero-dependency Google Drive v3 Cloud Storage adapter implementing `CloudMediaStorageAdapter`.
 * Reuses the operator's Google Cloud OAuth client (`YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET`)
 * with narrow `drive.file` scope, uploads rendered MP4s into an `AutoClip Clips` Drive folder,
 * deletes local MP4 files immediately after upload, and proxies HTTP Range streaming for Split Studio.
 */
export class GoogleDriveCloudStorageAdapter implements CloudMediaStorageAdapter {
  readonly deleteLocalAfterUpload: boolean;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly secrets: SecretStore;
  private readonly tokenRef: string;
  private readonly configuredFolderId?: string;
  private readonly folderName: string;
  private readonly fetchImpl: typeof fetch;
  private readonly nowMs: () => number;
  private readonly pendingStates = new Map<string, PendingPkce>();
  private connectedCache: boolean | null = null;

  constructor(options: GoogleDriveStorageOptions) {
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.secrets = options.secrets;
    this.tokenRef = options.tokenRef ?? 'gdrive_main';
    this.configuredFolderId = options.folderId?.trim() || undefined;
    this.folderName = options.folderName ?? 'AutoClip Clips';
    this.deleteLocalAfterUpload = options.deleteLocalAfterUpload ?? true;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  get enabled(): boolean {
    return this.connectedCache === true;
  }

  async isConnected(): Promise<boolean> {
    const raw = await this.secrets.getToken(this.tokenRef);
    const connected = Boolean(raw);
    this.connectedCache = connected;
    return connected;
  }

  async getStatus(): Promise<{ connected: boolean; folderId: string | null; deleteLocalAfterUpload: boolean }> {
    const token = await this.loadToken();
    this.connectedCache = Boolean(token);
    return {
      connected: Boolean(token),
      folderId: this.configuredFolderId ?? token?.folderId ?? null,
      deleteLocalAfterUpload: this.deleteLocalAfterUpload,
    };
  }

  beginOAuth(redirectUri: string): { authUrl: string; state: string } {
    if (!this.clientId || !this.clientSecret) {
      throw new Error('YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET must be set in .env before connecting Google Drive');
    }
    const state = base64Url(crypto.randomBytes(16));
    const codeVerifier = base64Url(crypto.randomBytes(32));
    const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());

    this.pendingStates.set(state, { codeVerifier, redirectUri, createdAtMs: this.nowMs() });

    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: DRIVE_SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state,
    });

    return { authUrl: `${GOOGLE_AUTH_URL}?${params.toString()}`, state };
  }

  async completeOAuth(input: { code: string; state: string }): Promise<{ connected: boolean; folderId: string }> {
    const pending = this.pendingStates.get(input.state);
    if (!pending) {
      throw new Error('Invalid or expired Google Drive OAuth state');
    }
    this.pendingStates.delete(input.state);

    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      code: input.code,
      code_verifier: pending.codeVerifier,
      redirect_uri: pending.redirectUri,
      grant_type: 'authorization_code',
    });

    const res = await this.fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new Error(`Google Drive token exchange failed (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };

    const existing = await this.loadToken();
    const refreshToken = data.refresh_token ?? existing?.refreshToken;
    if (!refreshToken) {
      throw new Error('Google OAuth did not return a refresh_token. Revoke access and reconnect with consent.');
    }

    const token: StoredDriveToken = {
      refreshToken,
      accessToken: data.access_token,
      expiresAtMs: this.nowMs() + Math.max(60, Number(data.expires_in ?? 3500) - 60) * 1000,
      folderId: this.configuredFolderId ?? existing?.folderId,
    };
    await this.saveToken(token);
    this.connectedCache = true;

    const folderId = await this.ensureFolder(data.access_token, token);
    return { connected: true, folderId };
  }

  private async loadToken(): Promise<StoredDriveToken | null> {
    const raw = await this.secrets.getToken(this.tokenRef);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredDriveToken;
    } catch {
      return null;
    }
  }

  private async saveToken(token: StoredDriveToken): Promise<void> {
    await this.secrets.putToken(this.tokenRef, JSON.stringify(token));
  }

  async getAccessToken(): Promise<string> {
    const token = await this.loadToken();
    if (!token) {
      this.connectedCache = false;
      throw new Error('Google Drive is not connected. Click Connect Google Drive in AutoClip.');
    }
    this.connectedCache = true;
    if (token.accessToken && token.expiresAtMs && this.nowMs() < token.expiresAtMs) {
      return token.accessToken;
    }

    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: token.refreshToken,
      grant_type: 'refresh_token',
    });
    const res = await this.fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new Error(`Google Drive token refresh failed (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { access_token: string; expires_in?: number };
    token.accessToken = data.access_token;
    token.expiresAtMs = this.nowMs() + Math.max(60, Number(data.expires_in ?? 3500) - 60) * 1000;
    await this.saveToken(token);
    return data.access_token;
  }

  private async ensureFolder(accessToken: string, token: StoredDriveToken): Promise<string> {
    if (this.configuredFolderId) return this.configuredFolderId;
    if (token.folderId) return token.folderId;

    const q = `mimeType='application/vnd.google-apps.folder' and name='${this.folderName.replace(/'/g, "\\'")}' and trashed=false`;
    const searchUrl = `${DRIVE_FILES_URL}?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`;
    const searchRes = await this.fetchImpl(searchUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (searchRes.ok) {
      const found = (await searchRes.json()) as { files?: Array<{ id: string }> };
      if (found.files && found.files.length > 0) {
        token.folderId = found.files[0].id;
        await this.saveToken(token);
        return token.folderId;
      }
    }

    const createRes = await this.fetchImpl(`${DRIVE_FILES_URL}?fields=id`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: this.folderName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    if (!createRes.ok) {
      throw new Error(`Google Drive folder creation failed (${createRes.status}): ${await createRes.text()}`);
    }
    const created = (await createRes.json()) as { id: string };
    token.folderId = created.id;
    await this.saveToken(token);
    return created.id;
  }

  async uploadClipFile(input: {
    localPath: string;
    key: string;
    contentType?: string;
  }): Promise<{ key: string; url: string; bytes: number; deletedLocal: boolean }> {
    const accessToken = await this.getAccessToken();
    const token = (await this.loadToken())!;
    const folderId = await this.ensureFolder(accessToken, token);
    const body = await fs.readFile(input.localPath);
    const contentType = input.contentType ?? 'video/mp4';
    const fileName = input.key.replace(/\//g, '_');

    // Step 1: Initiate Drive resumable upload session
    const initRes = await this.fetchImpl(DRIVE_UPLOAD_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': contentType,
        'X-Upload-Content-Length': String(body.byteLength),
      },
      body: JSON.stringify({
        name: fileName,
        parents: [folderId],
      }),
    });
    if (!initRes.ok) {
      throw new Error(`Google Drive upload init failed (${initRes.status}): ${await initRes.text()}`);
    }
    const uploadUri = initRes.headers.get('location');
    if (!uploadUri) {
      throw new Error('Google Drive did not return a resumable upload Location header');
    }

    // Step 2: PUT binary MP4 payload
    const putRes = await this.fetchImpl(uploadUri, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(body.byteLength),
      },
      body,
    });
    if (!putRes.ok) {
      throw new Error(`Google Drive upload PUT failed (${putRes.status}): ${await putRes.text()}`);
    }
    const uploaded = (await putRes.json()) as { id: string };

    let deletedLocal = false;
    if (this.deleteLocalAfterUpload) {
      await fs.unlink(input.localPath).catch(() => undefined);
      deletedLocal = true;
    }

    return {
      key: uploaded.id,
      url: `https://drive.google.com/file/d/${uploaded.id}/view`,
      bytes: body.byteLength,
      deletedLocal,
    };
  }

  async getSignedReadUrl(fileId: string): Promise<string> {
    return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
  }

  /**
   * Fetch an authenticated media stream from Google Drive (forwarding HTTP Range for <video> scrubbing).
   */
  async fetchMediaStream(fileId: string, rangeHeader?: string): Promise<Response> {
    const accessToken = await this.getAccessToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
    };
    if (rangeHeader) {
      headers.Range = rangeHeader;
    }
    return this.fetchImpl(`${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`, {
      method: 'GET',
      headers,
    });
  }

  async downloadToTempFile(fileId: string, destPath: string): Promise<string> {
    const res = await this.fetchMediaStream(fileId);
    if (!res.ok) {
      throw new Error(`Google Drive download failed (${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    await fs.mkdir(path.dirname(destPath), { recursive: true });
    await fs.writeFile(destPath, buf);
    return destPath;
  }

  async deleteObject(fileId: string): Promise<void> {
    const accessToken = await this.getAccessToken();
    const res = await this.fetchImpl(`${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Google Drive delete failed (${res.status}): ${await res.text()}`);
    }
  }
}
