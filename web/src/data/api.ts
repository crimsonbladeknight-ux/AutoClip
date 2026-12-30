import type {
  Bounty,
  Channel,
  Clip,
  ClipPreset,
  ClipRecipe,
  CostSummaryResponse,
  DailyMetricPoint,
  ExploreBountiesResponse,
  ModelCostRate,
  ProvidersStatusResponse,
  Publication,
  RevisionComment,
  SourceHotspot,
  SubmissionStatus,
  WorkerJob,
} from './types';

export interface LiveAppState {
  bounties: Bounty[];
  channels: Channel[];
  clips: Clip[];
  publications: Publication[];
  jobs: WorkerJob[];
  dailyMetrics: DailyMetricPoint[];
  quota: Record<string, number>;
  freeDiskBytes: number;
  diskPaused: boolean;
  serverTime: string;
}

const CHANNEL_COLORS = ['#5B5CE6', '#0EA5E9', '#9333EA', '#14B8A6', '#10B981'];

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function fetchLiveState(): Promise<LiveAppState> {
  const res = await fetch('/api/state', { cache: 'no-store' });
  if (!res.ok) throw new Error(`Failed to fetch /api/state (${res.status})`);
  const raw = (await res.json()) as {
    bounties: Array<Record<string, unknown>>;
    sourceAssets: Array<Record<string, unknown>>;
    channels: Array<Record<string, unknown>>;
    clips: Array<Record<string, unknown>>;
    clipVersions: Array<Record<string, unknown>>;
    revisionComments: Array<Record<string, unknown>>;
    publications: Array<Record<string, unknown>>;
    submissions: Array<Record<string, unknown>>;
    jobs: Array<Record<string, unknown>>;
    quota?: Record<string, number>;
    freeDiskBytes: number;
    diskPaused: boolean;
    serverTime: string;
  };

  const bounties: Bounty[] = raw.bounties.map((b) => {
    const id = String(b.id);
    const rules = safeJson(b.rules_json, {
      minSec: 15,
      maxSec: 60,
      requiredHashtags: [] as string[],
      notes: '',
    });
    const assets = raw.sourceAssets
      .filter((a) => String(a.bounty_id) === id)
      .map((a) => ({
        id: String(a.id),
        title: String(a.source_url ?? a.local_video_path ?? a.id),
        url: String(a.source_url ?? ''),
        durationSec: Number(a.duration_sec ?? 0),
      }));
    return {
      id,
      name: String(b.name),
      brand: String(b.external_id ?? 'Content Rewards'),
      status: b.status as Bounty['status'],
      type: b.type as Bounty['type'],
      cpmCents: Number(b.cpm_cents ?? 0),
      minPayoutCents: Number(b.min_payout_cents ?? 0),
      maxPayoutCents: Number(b.max_payout_cents ?? 0),
      prePostReview: Boolean(b.pre_post_review),
      isLegacy: Boolean(b.is_legacy),
      rules: {
        minSec: Number(rules.minSec ?? 15),
        maxSec: Number(rules.maxSec ?? 60),
        requiredHashtags: Array.isArray(rules.requiredHashtags)
          ? rules.requiredHashtags
          : [],
        notes: String(rules.notes ?? ''),
      },
      sourceAssets: assets,
    };
  });

  const channels: Channel[] = raw.channels.map((ch, i) => ({
    id: String(ch.id),
    name: String(ch.name),
    handle: String(ch.youtube_channel_id),
    linkedToContentRewards: Boolean(ch.linked_to_content_rewards),
    color: CHANNEL_COLORS[i % CHANNEL_COLORS.length],
    subscribers: 0,
    uploadsToday: raw.publications.filter((p) => String(p.channel_id) === String(ch.id))
      .length,
    dailyQuotaLimit: 100,
  }));

  const clips: Clip[] = raw.clips.map((c) => {
    const clipId = String(c.id);
    const versions = raw.clipVersions
      .filter((v) => String(v.clip_id) === clipId)
      .map((v) => {
        const verId = String(v.id);
        const recipe = safeJson<Partial<ClipRecipe>>(v.recipe_json, {});
        const comments: RevisionComment[] = raw.revisionComments
          .filter((rc) => String(rc.clip_version_id) === verId)
          .map((rc) => ({
            id: String(rc.id),
            source: rc.source as RevisionComment['source'],
            author:
              rc.source === 'youtube_viewer'
                ? 'YouTube Viewer'
                : 'crimsonbladeknight-ux',
            timestampSec:
              rc.timestamp_sec != null ? Number(rc.timestamp_sec) : null,
            text: String(rc.text),
            createdAt: String(rc.created_at),
          }));
        return {
          id: verId,
          versionNumber: Number(v.version_number),
          parentVersionId: v.parent_version_id ? String(v.parent_version_id) : null,
          kind: v.kind as Clip['versions'][number]['kind'],
          status: v.status as Clip['versions'][number]['status'],
          recipe: {
            startMs: Number(recipe.startMs ?? c.start_ms ?? 0),
            endMs: Number(recipe.endMs ?? c.end_ms ?? 0),
            hook: String(recipe.hook ?? 'Clip hook'),
            preset: (recipe.preset as ClipPreset) ?? 'bold-pop',
            accentColor: String(recipe.accentColor ?? '#FACC15'),
            fontSize: recipe.fontSize ?? 'lg',
            showHookBanner: recipe.showHookBanner ?? true,
          },
          changeSummary: String(v.change_summary ?? ''),
          captionPreview: String(c.transcript ?? '')
            .split(/[.!?]+/)
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
            .slice(0, 3),
          videoPath: v.video_path ? String(v.video_path) : null,
          cloudStorageKey: v.cloud_storage_key ? String(v.cloud_storage_key) : null,
          cloudStorageUrl: v.cloud_storage_url ? String(v.cloud_storage_url) : null,
          errorMessage: v.error_message ? String(v.error_message) : null,
          revisionComments: comments,
        };
      });

    return {
      id: clipId,
      bountyId: String(c.bounty_id),
      sourceAssetId: String(c.source_asset_id),
      title: String(c.transcript ?? '').slice(0, 56) || clipId,
      startMs: Number(c.start_ms),
      endMs: Number(c.end_ms),
      transcript: String(c.transcript ?? ''),
      status: c.status as Clip['status'],
      versions,
    };
  });

  const publications: Publication[] = raw.publications.map((p) => {
    const pubId = String(p.id);
    const sub = raw.submissions.find((s) => String(s.publication_id) === pubId);
    const publishedAt = String(p.published_at ?? '');
    const minutesSincePublish = publishedAt
      ? Math.max(0, Math.floor((Date.now() - Date.parse(publishedAt)) / 60_000))
      : 0;
    return {
      id: pubId,
      bountyId: String(p.bounty_id),
      clipId: String(p.clip_id),
      clipVersionId: String(p.clip_version_id),
      channelId: String(p.channel_id),
      title: String(p.youtube_video_id ?? pubId),
      youtubeVideoId: p.youtube_video_id ? String(p.youtube_video_id) : null,
      publishedAt: publishedAt || 'Draft',
      minutesSincePublish,
      views: Number(p.latest_views ?? 0),
      estNetEarningsCents: Number(p.est_net_cents ?? 0),
      settledPayoutCents: 0,
      submissionStatus:
        (sub?.status as SubmissionStatus | undefined) ?? 'not_submitted',
      reviewComment: sub?.review_comment ? String(sub.review_comment) : null,
      topViewerComment: null,
    };
  });

  const jobs: WorkerJob[] = raw.jobs.map((j) => {
    const rawStatus = String(j.status ?? 'queued');
    const mappedStatus: WorkerJob['status'] =
      rawStatus === 'completed'
        ? 'done'
        : rawStatus === 'running'
          ? 'running'
          : rawStatus === 'queued'
            ? 'queued'
            : rawStatus === 'failed' || rawStatus === 'dead'
              ? 'failed'
              : 'retrying';
    const attempts = Number(j.attempts ?? 0);
    const lastError = j.lastError ? String(j.lastError) : null;
    return {
      id: String(j.id),
      lane: (j.lane as WorkerJob['lane']) ?? 'stats',
      label: `${String(j.lane)} · ${String(j.id)}`,
      status: mappedStatus,
      attempts,
      lastError,
      detail: lastError ?? `Attempts: ${attempts}`,
      updatedAt: String(j.updatedAt ?? ''),
    };
  });

  // Derive daily metrics strictly from real SQLite publications (no mock points)
  const byDay = new Map<string, DailyMetricPoint>();
  for (const pub of publications) {
    const day =
      pub.publishedAt && pub.publishedAt !== 'Draft'
        ? new Date(pub.publishedAt).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
          })
        : 'Today';
    const prev = byDay.get(day) ?? {
      date: day,
      earningsUsd: 0,
      views: 0,
      clipsPublished: 0,
    };
    prev.earningsUsd += Math.round(pub.estNetEarningsCents / 100);
    prev.views += pub.views;
    prev.clipsPublished += 1;
    byDay.set(day, prev);
  }

  return {
    bounties,
    channels,
    clips,
    publications,
    jobs,
    dailyMetrics: [...byDay.values()],
    quota: raw.quota ?? {},
    freeDiskBytes: Number(raw.freeDiskBytes ?? 0),
    diskPaused: Boolean(raw.diskPaused),
    serverTime: String(raw.serverTime ?? new Date().toISOString()),
  };
}

export async function apiStartContentRewardsOAuth(): Promise<{ authUrl: string }> {
  const res = await fetch('/api/auth/content-rewards/start', { method: 'POST' });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiSyncBounties(): Promise<{
  syncedCount: number;
  archivedCount: number;
  extractedAssetsCount: number;
}> {
  const res = await fetch('/api/bounties/sync', { method: 'POST' });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiCreateBounty(input: {
  name: string;
  cpmCents: number;
  type: 'cpm' | 'per_post' | 'pool';
  prePostReview: boolean;
  isLegacy?: boolean;
  remainingBudgetCents?: number | null;
}) {
  const res = await fetch('/api/bounties', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiToggleBountyStatus(
  id: string,
  status: 'active' | 'paused',
) {
  const res = await fetch(`/api/bounties/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiAttachSourceAsset(bountyId: string, sourceInput: string) {
  const trimmed = sourceInput.trim();
  const isUrl = /^https?:\/\//i.test(trimmed);
  const res = await fetch(
    `/api/bounties/${encodeURIComponent(bountyId)}/source-assets`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        isUrl ? { sourceUrl: trimmed } : { localVideoPath: trimmed },
      ),
    },
  );
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiCreateChannel(input: {
  name: string;
  youtubeChannelId: string;
  linkedToContentRewards: boolean;
}) {
  const res = await fetch('/api/channels', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiToggleChannelLinked(
  id: string,
  linkedToContentRewards: boolean,
) {
  const res = await fetch(`/api/channels/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ linkedToContentRewards }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiAddRevisionComment(
  clipVersionId: string,
  text: string,
  timestampSec: number | null,
) {
  const res = await fetch(
    `/api/clip-versions/${encodeURIComponent(clipVersionId)}/comments`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, timestampSec, source: 'operator' }),
    },
  );
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiApplyRevisionChanges(clipVersionId: string) {
  const res = await fetch(
    `/api/clip-versions/${encodeURIComponent(clipVersionId)}/apply-changes`,
    { method: 'POST' },
  );
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiRemakeClipVersion(
  clipVersionId: string,
  commentHint?: string,
) {
  const res = await fetch(
    `/api/clip-versions/${encodeURIComponent(clipVersionId)}/remake`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commentHint }),
    },
  );
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiRejectClip(clipId: string) {
  const res = await fetch(`/api/clips/${encodeURIComponent(clipId)}/reject`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiStartYouTubeOAuth(): Promise<{ authUrl: string }> {
  const res = await fetch('/api/auth/youtube/start', { method: 'POST' });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiGenerateClips(
  bountyId: string,
  sourceAssetId: string,
  clipCount = 3,
  versionsPerClip = 2,
): Promise<{ jobId: string }> {
  const res = await fetch(
    `/api/bounties/${encodeURIComponent(bountyId)}/generate-clips`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceAssetId, clipCount, versionsPerClip }),
    },
  );
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiApprovePublish(input: {
  clipId: string;
  clipVersionId: string;
  channelId: string;
  confirmCrossChannel: boolean;
  overrideUnlinked: boolean;
}): Promise<{ ok: boolean; message?: string; mode?: string; publicationId?: string; reason?: string }> {
  const res = await fetch('/api/publish/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    message?: string;
    mode?: string;
    publicationId?: string;
    reason?: string;
    error?: string;
  };
  if (!res.ok || data.ok === false) {
    return {
      ok: false,
      message: data.message ?? data.reason ?? data.error ?? `Publish failed (${res.status})`,
    };
  }
  return {
    ok: true,
    mode: data.mode,
    publicationId: data.publicationId,
    message:
      data.mode === 'export_draft'
        ? `Approved & exported MP4 draft (${data.publicationId}).`
        : `Queued YouTube upload + auto-submit (${data.publicationId}).`,
  };
}

export async function apiPollStats(force = false): Promise<{ polledCount: number; chunks: number }> {
  const res = await fetch(`/api/tracking/poll-stats${force ? '?force=1' : ''}`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiSyncPayouts(): Promise<{ syncedCount: number }> {
  const res = await fetch('/api/tracking/sync-payouts', { method: 'POST' });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiSynthesizeComments(
  publicationId: string,
): Promise<{ clipId: string; clipVersionId: string; commentsFetched: number }> {
  const res = await fetch(
    `/api/publications/${encodeURIComponent(publicationId)}/synthesize-comments`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maxPages: 2 }),
    },
  );
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiRunDiskCleanup(): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  const res = await fetch('/api/retention/cleanup', { method: 'POST' });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiExploreBounties(
  q = '',
  platform = 'youtube',
): Promise<ExploreBountiesResponse> {
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (platform) params.set('platform', platform);
  const res = await fetch(`/api/bounties/explore?${params.toString()}`, {
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiGetSourceHotspots(
  sourceAssetId: string,
): Promise<{ hotspots: SourceHotspot[] }> {
  const res = await fetch(
    `/api/source-assets/${encodeURIComponent(sourceAssetId)}/hotspots`,
    { cache: 'no-store' },
  );
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiExtractSourceHotspots(
  sourceAssetId: string,
): Promise<{ hotspots: SourceHotspot[] }> {
  const res = await fetch(
    `/api/source-assets/${encodeURIComponent(sourceAssetId)}/extract-hotspots`,
    { method: 'POST' },
  );
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiPatchHotspot(
  hotspotId: string,
  patch: { pinned?: boolean; excluded?: boolean },
): Promise<SourceHotspot> {
  const res = await fetch(`/api/hotspots/${encodeURIComponent(hotspotId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiGetCostSummary(): Promise<CostSummaryResponse> {
  const res = await fetch('/api/cost/summary', { cache: 'no-store' });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiGetCostRates(): Promise<{ rates: ModelCostRate[] }> {
  const res = await fetch('/api/cost/rates', { cache: 'no-store' });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiUpdateCostRate(payload: {
  model: string;
  inputPerMtokUsd: number;
  outputPerMtokUsd: number;
  cacheReadPerMtokUsd: number;
}): Promise<{ rates: ModelCostRate[] }> {
  const res = await fetch('/api/cost/rates', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiGetProvidersStatus(): Promise<ProvidersStatusResponse> {
  const res = await fetch('/api/providers/status', { cache: 'no-store' });
  if (!res.ok) {
    // Graceful fallback to individual Content Rewards status if unified endpoint errors
    const crRes = await fetch('/api/auth/content-rewards/status', {
      cache: 'no-store',
    }).catch(() => null);
    const crJson = crRes && crRes.ok ? ((await crRes.json()) as { connected: boolean }) : { connected: false };
    return {
      contentRewards: {
        connected: crJson.connected,
        authStartUrl: '/api/auth/content-rewards/start',
        syncUrl: '/api/bounties/sync',
      },
      whop: {
        connected: false,
        connectUrl: '/api/providers/whop/connect',
        syncUrl: '/api/providers/whop/sync',
      },
      googleDrive: {
        connected: false,
        folderId: null,
        deleteLocalAfterUpload: false,
        authStartUrl: '/api/auth/google-drive/start',
      },
      youtube: {
        channelCount: 0,
        authStartUrl: '/api/auth/youtube/start',
      },
    };
  }
  return res.json();
}

export async function apiDisconnectContentRewards(): Promise<{ ok: boolean }> {
  const res = await fetch('/api/auth/content-rewards/disconnect', {
    method: 'POST',
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiStartGoogleDriveOAuth(): Promise<{ authUrl: string }> {
  const res = await fetch('/api/auth/google-drive/start', { method: 'POST' });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiConnectWhop(
  apiKey: string,
  companyId?: string,
): Promise<{ ok: boolean }> {
  const res = await fetch('/api/providers/whop/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey, companyId }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiSyncWhopBounties(): Promise<{
  syncedCount: number;
  archivedCount?: number;
}> {
  const res = await fetch('/api/providers/whop/sync', { method: 'POST' });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function apiDisconnectWhop(): Promise<{ ok: boolean }> {
  const res = await fetch('/api/providers/whop/disconnect', { method: 'POST' });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}
