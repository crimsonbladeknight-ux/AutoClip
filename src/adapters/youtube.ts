import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { YouTubeStatsAdapter, YouTubeUploadAdapter } from '../infra/schema.ts';
import type { SecretStore } from '../infra/secrets.ts';
import type { ErrorKind } from '../infra/quota-and-jobs.ts';
import { chunkVideoIds } from '../domain/earnings-and-tracking.ts';

export const YOUTUBE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
] as const;

export class YouTubeApiError extends Error {
  readonly status: number;
  readonly errorKind: ErrorKind;

  constructor(message: string, status: number, errorKind: ErrorKind) {
    super(message);
    this.name = 'YouTubeApiError';
    this.status = status;
    this.errorKind = errorKind;
  }
}

export function classifyYouTubeError(status: number, bodyText: string): ErrorKind {
  const lower = bodyText.toLowerCase();
  if (
    status === 403 &&
    (lower.includes('quotaexceeded') ||
      lower.includes('dailylimitexceeded') ||
      lower.includes('uploadlimitexceeded'))
  ) {
    return 'quota_exhausted';
  }
  if (status === 429 || status >= 500) {
    return 'transient';
  }
  return 'permanent';
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function buildYouTubeAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', YOUTUBE_OAUTH_SCOPES.join(' '));
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export async function exchangeCodeForTokens(params: {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  fetchImpl?: typeof fetch;
}): Promise<{ accessToken: string; refreshToken: string; expiresInSec: number }> {
  const fetchFn = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
    grant_type: 'authorization_code',
  });
  const res = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new YouTubeApiError(
      `YouTube token exchange failed (${res.status}): ${text}`,
      res.status,
      classifyYouTubeError(res.status, text),
    );
  }
  const parsed = JSON.parse(text) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!parsed.access_token || !parsed.refresh_token) {
    throw new YouTubeApiError(
      'YouTube OAuth response missing access_token or refresh_token (ensure prompt=consent & access_type=offline)',
      502,
      'permanent',
    );
  }
  return {
    accessToken: parsed.access_token,
    refreshToken: parsed.refresh_token,
    expiresInSec: parsed.expires_in ?? 3600,
  };
}

export async function refreshAccessToken(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetchImpl?: typeof fetch;
}): Promise<{ accessToken: string; expiresInSec: number }> {
  const fetchFn = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    refresh_token: params.refreshToken,
    grant_type: 'refresh_token',
  });
  const res = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new YouTubeApiError(
      `YouTube token refresh failed (${res.status}): ${text}`,
      res.status,
      classifyYouTubeError(res.status, text),
    );
  }
  const parsed = JSON.parse(text) as { access_token?: string; expires_in?: number };
  if (!parsed.access_token) {
    throw new YouTubeApiError('YouTube refresh response missing access_token', 502, 'permanent');
  }
  return {
    accessToken: parsed.access_token,
    expiresInSec: parsed.expires_in ?? 3600,
  };
}

export async function fetchMyYouTubeChannel(params: {
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<{ youtubeChannelId: string; name: string }> {
  const fetchFn = params.fetchImpl ?? fetch;
  const res = await fetchFn(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
    {
      headers: { Authorization: `Bearer ${params.accessToken}` },
    },
  );
  const text = await res.text();
  if (!res.ok) {
    throw new YouTubeApiError(
      `channels.list(mine=true) failed (${res.status}): ${text}`,
      res.status,
      classifyYouTubeError(res.status, text),
    );
  }
  const parsed = JSON.parse(text) as {
    items?: Array<{ id?: string; snippet?: { title?: string } }>;
  };
  const first = parsed.items?.[0];
  if (!first?.id) {
    throw new YouTubeApiError('No YouTube channel found for authorized account', 404, 'permanent');
  }
  return {
    youtubeChannelId: first.id,
    name: first.snippet?.title ?? first.id,
  };
}

export class GoogleYouTubeUploadAdapter implements YouTubeUploadAdapter {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly secrets: SecretStore;
  private readonly fetchImpl: typeof fetch;

  constructor(params: {
    clientId: string;
    clientSecret: string;
    secrets: SecretStore;
    fetchImpl?: typeof fetch;
  }) {
    this.clientId = params.clientId;
    this.clientSecret = params.clientSecret;
    this.secrets = params.secrets;
    this.fetchImpl = params.fetchImpl ?? fetch;
  }

  async uploadShort(input: {
    channelTokenRef: string;
    videoPath: string;
    title: string;
    description: string;
    privacyStatus: 'public' | 'unlisted';
  }): Promise<{ youtubeVideoId: string }> {
    const refreshToken = await this.secrets.getToken(input.channelTokenRef);
    if (!refreshToken) {
      throw new YouTubeApiError(
        `Missing stored OAuth refresh token for ${input.channelTokenRef}`,
        401,
        'permanent',
      );
    }

    const { accessToken } = await refreshAccessToken({
      clientId: this.clientId,
      clientSecret: this.clientSecret,
      refreshToken,
      fetchImpl: this.fetchImpl,
    });

    const videoBytes = await fs.readFile(input.videoPath);
    const metadata = {
      snippet: {
        title: input.title,
        description: input.description,
        categoryId: '22',
      },
      status: {
        privacyStatus: input.privacyStatus,
        selfDeclaredMadeForKids: false,
      },
    };

    // Step 1: Initiate resumable upload session
    const initRes = await this.fetchImpl(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(videoBytes.byteLength),
          'X-Upload-Content-Type': 'video/mp4',
        },
        body: JSON.stringify(metadata),
      },
    );
    if (!initRes.ok) {
      const errText = await initRes.text();
      throw new YouTubeApiError(
        `videos.insert init failed (${initRes.status}): ${errText}`,
        initRes.status,
        classifyYouTubeError(initRes.status, errText),
      );
    }
    const uploadUrl = initRes.headers.get('location');
    if (!uploadUrl) {
      throw new YouTubeApiError('videos.insert resumable init missing Location header', 502, 'transient');
    }

    // Step 2: Upload MP4 payload to resumable session URL
    const putRes = await this.fetchImpl(uploadUrl, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'video/mp4',
        'Content-Length': String(videoBytes.byteLength),
      },
      body: videoBytes,
    });
    const putText = await putRes.text();
    if (!putRes.ok) {
      throw new YouTubeApiError(
        `videos.insert upload failed (${putRes.status}): ${putText}`,
        putRes.status,
        classifyYouTubeError(putRes.status, putText),
      );
    }
    const uploaded = JSON.parse(putText) as { id?: string };
    if (!uploaded.id) {
      throw new YouTubeApiError('videos.insert response missing video id', 502, 'transient');
    }
    return { youtubeVideoId: uploaded.id };
  }
}

export class GoogleYouTubeStatsAdapter implements YouTubeStatsAdapter {
  private readonly getAccessToken: () => Promise<string>;
  private readonly fetchImpl: typeof fetch;

  constructor(params: { getAccessToken: () => Promise<string>; fetchImpl?: typeof fetch }) {
    this.getAccessToken = params.getAccessToken;
    this.fetchImpl = params.fetchImpl ?? fetch;
  }

  async batchGetStats(
    videoIds: string[],
  ): Promise<Array<{ youtubeVideoId: string; views: number; likes: number; comments: number }>> {
    const batches = chunkVideoIds(videoIds, 50);
    if (batches.length === 0) return [];
    const token = await this.getAccessToken();
    const out: Array<{ youtubeVideoId: string; views: number; likes: number; comments: number }> = [];

    for (const batch of batches) {
      const url = new URL('https://www.googleapis.com/youtube/v3/videos');
      url.searchParams.set('part', 'statistics');
      url.searchParams.set('id', batch.join(','));
      const res = await this.fetchImpl(url.toString(), {
        headers: { Authorization: `Bearer ${token}` },
      });
      const text = await res.text();
      if (!res.ok) {
        throw new YouTubeApiError(
          `videos.batchGetStats failed (${res.status}): ${text}`,
          res.status,
          classifyYouTubeError(res.status, text),
        );
      }
      const parsed = JSON.parse(text) as {
        items?: Array<{
          id?: string;
          statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
        }>;
      };
      for (const item of parsed.items ?? []) {
        if (!item.id) continue;
        out.push({
          youtubeVideoId: item.id,
          views: Number(item.statistics?.viewCount ?? 0),
          likes: Number(item.statistics?.likeCount ?? 0),
          comments: Number(item.statistics?.commentCount ?? 0),
        });
      }
    }
    return out;
  }

  async listCommentThreads(
    youtubeVideoId: string,
    maxPages = 2,
  ): Promise<Array<{ author: string; text: string; likeCount: number }>> {
    const token = await this.getAccessToken();
    const out: Array<{ author: string; text: string; likeCount: number }> = [];
    let pageToken: string | undefined;

    for (let page = 0; page < Math.max(1, maxPages); page++) {
      const url = new URL('https://www.googleapis.com/youtube/v3/commentThreads');
      url.searchParams.set('part', 'snippet');
      url.searchParams.set('videoId', youtubeVideoId);
      url.searchParams.set('maxResults', '100');
      url.searchParams.set('order', 'relevance');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await this.fetchImpl(url.toString(), {
        headers: { Authorization: `Bearer ${token}` },
      });
      const text = await res.text();
      if (!res.ok) {
        throw new YouTubeApiError(
          `commentThreads.list failed (${res.status}): ${text}`,
          res.status,
          classifyYouTubeError(res.status, text),
        );
      }
      const parsed = JSON.parse(text) as {
        nextPageToken?: string;
        items?: Array<{
          snippet?: {
            topLevelComment?: {
              snippet?: { authorDisplayName?: string; textDisplay?: string; likeCount?: number };
            };
          };
        }>;
      };
      for (const item of parsed.items ?? []) {
        const s = item.snippet?.topLevelComment?.snippet;
        if (!s?.textDisplay) continue;
        out.push({
          author: s.authorDisplayName ?? 'viewer',
          text: s.textDisplay,
          likeCount: Number(s.likeCount ?? 0),
        });
      }
      if (!parsed.nextPageToken) break;
      pageToken = parsed.nextPageToken;
    }
    return out;
  }
}
