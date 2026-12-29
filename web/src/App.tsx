import { useCallback, useEffect, useMemo, useState } from 'react';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { DashboardView } from './views/DashboardView';
import { SplitStudioView } from './views/SplitStudioView';
import {
  AnalyticsView,
  ChannelsView,
} from './views/WorkspaceViews';
import { BountiesView } from './views/BountiesView';
import { CostView } from './views/CostView';
import { JobQueueView } from './views/JobQueueView';
import {
  apiAddRevisionComment,
  apiApplyRevisionChanges,
  apiApprovePublish,
  apiAttachSourceAsset,
  apiConnectWhop,
  apiCreateBounty,
  apiCreateChannel,
  apiDisconnectContentRewards,
  apiDisconnectWhop,
  apiGenerateClips,
  apiGetProvidersStatus,
  apiPollStats,
  apiRejectClip,
  apiRemakeClipVersion,
  apiRunDiskCleanup,
  apiStartContentRewardsOAuth,
  apiStartGoogleDriveOAuth,
  apiStartYouTubeOAuth,
  apiSyncBounties,
  apiSyncPayouts,
  apiSyncWhopBounties,
  apiSynthesizeComments,
  apiToggleBountyStatus,
  apiToggleChannelLinked,
  fetchLiveState,
} from './data/api';
import type {
  Bounty,
  Channel,
  Clip,
  DailyMetricPoint,
  NavSection,
  ProvidersStatusResponse,
  Publication,
  WorkerJob,
} from './data/types';

export function App() {
  const [active, setActive] = useState<NavSection>('dashboard');
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [search, setSearch] = useState('');

  const [bounties, setBounties] = useState<Bounty[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [clips, setClips] = useState<Clip[]>([]);
  const [publications, setPublications] = useState<Publication[]>([]);
  const [jobs, setJobs] = useState<WorkerJob[]>([]);
  const [dailyMetrics, setDailyMetrics] = useState<DailyMetricPoint[]>([]);
  const [quota, setQuota] = useState<Record<string, number>>({});
  const [freeDiskBytes, setFreeDiskBytes] = useState<number>(0);
  const [diskPaused, setDiskPaused] = useState<boolean>(false);
  const [providersStatus, setProvidersStatus] =
    useState<ProvidersStatusResponse | null>(null);
  const [connectionState, setConnectionState] = useState<
    'connecting' | 'live' | 'offline'
  >('connecting');
  const [selectedClipId, setSelectedClipId] = useState<string>('');
  const [plannedBountyId, setPlannedBountyId] = useState<string | undefined>(
    undefined,
  );
  const [plannedSourceAssetId, setPlannedSourceAssetId] = useState<
    string | undefined
  >(undefined);

  const refreshState = useCallback(async () => {
    try {
      const [live, providers] = await Promise.all([
        fetchLiveState(),
        apiGetProvidersStatus().catch(() => null),
      ]);
      setBounties(live.bounties);
      setChannels(live.channels);
      setClips(live.clips);
      setPublications(live.publications);
      setJobs(live.jobs);
      setDailyMetrics(live.dailyMetrics);
      setQuota(live.quota);
      setFreeDiskBytes(live.freeDiskBytes);
      setDiskPaused(live.diskPaused);
      if (providers) setProvidersStatus(providers);
      setConnectionState('live');
      setSelectedClipId((prev) => prev || live.clips[0]?.id || '');
    } catch {
      setConnectionState('offline');
    }
  }, []);

  useEffect(() => {
    void refreshState();

    const es = new EventSource('/api/events');
    const onEvent = () => {
      setConnectionState('live');
      void refreshState();
    };
    const onFocus = () => {
      void refreshState();
    };
    es.addEventListener('connected', () => setConnectionState('live'));
    es.addEventListener('state.changed', onEvent);
    es.addEventListener('job.claimed', onEvent);
    es.addEventListener('job.completed', onEvent);
    es.addEventListener('job.failed', onEvent);
    es.addEventListener('disk.low', onEvent);
    es.onerror = () => setConnectionState('offline');
    window.addEventListener('focus', onFocus);

    return () => {
      es.close();
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshState]);

  const pendingApprovalCount = useMemo(
    () =>
      clips.reduce(
        (sum, c) =>
          sum +
          c.versions.filter((v) => v.status === 'pending_approval').length,
        0,
      ),
    [clips],
  );

  const runningJobsCount = useMemo(
    () => jobs.filter((j) => j.status === 'running').length,
    [jobs],
  );

  const urgentAlerts = useMemo(
    () =>
      publications.filter(
        (p) =>
          p.submissionStatus === 'pending' && p.minutesSincePublish <= 30,
      ).length,
    [publications],
  );

  const q = search.trim().toLowerCase();
  const visibleClips = q
    ? clips.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.transcript.toLowerCase().includes(q),
      )
    : clips;
  const visiblePublications = q
    ? publications.filter((p) => p.title.toLowerCase().includes(q))
    : publications;
  const visibleBounties = q
    ? bounties.filter(
        (b) =>
          b.name.toLowerCase().includes(q) ||
          b.brand.toLowerCase().includes(q),
      )
    : bounties;

  return (
    <div className="flex min-h-screen bg-[#F8F9FA] text-[#111827]">
      <Sidebar
        active={active}
        onSelect={setActive}
        collapsed={collapsed}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        pendingApprovalCount={pendingApprovalCount}
        runningJobsCount={runningJobsCount}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          active={active}
          onToggleSidebar={() => {
            if (window.innerWidth < 768) {
              setMobileNavOpen((o) => !o);
            } else {
              setCollapsed((c) => !c);
            }
          }}
          search={search}
          onSearchChange={setSearch}
          onNavigate={setActive}
          urgentAlerts={urgentAlerts}
        />

        {connectionState === 'offline' && (
          <div className="border-b border-amber-200 bg-amber-50 px-6 py-2 text-[12px] text-amber-900">
            Local AutoClip server (`127.0.0.1:4310`) is offline — start it with{' '}
            <code className="font-mono font-semibold">npm run start:server</code>{' '}
            to load live SQLite state and SSE updates.
          </div>
        )}

        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-5 sm:px-6 sm:py-6">
          {q && (
            <div className="mb-4 flex items-center justify-between rounded-lg border border-indigo-200 bg-indigo-50/60 px-3.5 py-2 text-[12px] text-indigo-900">
              <span>
                Filtering by <strong>“{search.trim()}”</strong>
              </span>
              <button
                type="button"
                onClick={() => setSearch('')}
                className="font-semibold text-indigo-700 hover:underline"
              >
                Clear filter
              </button>
            </div>
          )}
          {active === 'dashboard' && (
            <DashboardView
              publications={visiblePublications}
              channels={channels}
              clips={visibleClips}
              dailyMetrics={dailyMetrics}
              providersStatus={providersStatus}
              onConnectContentRewards={async () => {
                const { authUrl } = await apiStartContentRewardsOAuth();
                window.open(authUrl, '_blank', 'noopener,noreferrer');
              }}
              onNavigate={setActive}
            />
          )}

          {active === 'studio' && (
            <SplitStudioView
              bounties={bounties}
              channels={channels}
              clips={visibleClips}
              publications={publications}
              selectedClipId={selectedClipId}
              onSelectClip={setSelectedClipId}
              onAddComment={(_clipId, versionId, text, timestampSec) => {
                void apiAddRevisionComment(versionId, text, timestampSec).then(() =>
                  refreshState(),
                );
              }}
              onApplyChanges={(_clipId, versionId) => {
                void apiApplyRevisionChanges(versionId).then(() => refreshState());
              }}
              onRemakeClip={(_clipId, versionId) => {
                void apiRemakeClipVersion(versionId).then(() => refreshState());
              }}
              onRejectClip={(clipId) => {
                void apiRejectClip(clipId).then(() => refreshState());
              }}
              onApproveAndPublish={async (
                clipId,
                versionId,
                channelId,
                opts,
              ) => {
                const res = await apiApprovePublish({
                  clipId,
                  clipVersionId: versionId,
                  channelId,
                  confirmCrossChannel: opts.confirmCrossChannel,
                  overrideUnlinked: opts.overrideUnlinked,
                });
                await refreshState();
                return { ok: res.ok, message: res.message ?? 'Done' };
              }}
              searchActive={Boolean(q)}
              onClearSearch={() => setSearch('')}
              plannedBountyId={plannedBountyId}
              plannedSourceAssetId={plannedSourceAssetId}
              onGenerateClips={async (bountyId, sourceAssetId) => {
                const { jobId } = await apiGenerateClips(bountyId, sourceAssetId);
                await refreshState();
                return `Queued durable 3×2 clip generation pipeline (${jobId}).`;
              }}
            />
          )}

          {active === 'cost' && <CostView />}

          {active === 'analytics' && (
            <AnalyticsView
              publications={visiblePublications}
              bounties={bounties}
              channels={channels}
              onPollStats={async () => {
                const r = await apiPollStats(true);
                await refreshState();
                return `Polled ${r.polledCount} Publication(s) in ${r.chunks} batch call(s).`;
              }}
              onSyncPayouts={async () => {
                const r = await apiSyncPayouts();
                await refreshState();
                return `Synced ${r.syncedCount} Content Rewards payout(s).`;
              }}
              onSynthesizeFromComments={(pub) => {
                void apiSynthesizeComments(pub.id)
                  .then((res) => {
                    setSelectedClipId(res.clipId);
                    return refreshState();
                  })
                  .then(() => setActive('studio'));
              }}
            />
          )}

          {active === 'bounties' && (
            <BountiesView
              bounties={visibleBounties}
              clips={clips}
              publications={publications}
              providersStatus={providersStatus}
              onPlanClipsInStudio={(bountyId, sourceAssetId) => {
                setPlannedBountyId(bountyId);
                setPlannedSourceAssetId(sourceAssetId);
                setActive('studio');
              }}
              onConnectContentRewards={async () => {
                const { authUrl } = await apiStartContentRewardsOAuth();
                window.open(authUrl, '_blank', 'noopener,noreferrer');
              }}
              onDisconnectContentRewards={async () => {
                await apiDisconnectContentRewards();
                await refreshState();
              }}
              onSyncBounties={async () => {
                const res = await apiSyncBounties();
                await refreshState();
                return `Synced ${res.syncedCount} Bounty(ies), archived ${res.archivedCount}, extracted ${res.extractedAssetsCount} Source Asset(s).`;
              }}
              onConnectWhop={async (apiKey, companyId) => {
                await apiConnectWhop(apiKey, companyId);
                await refreshState();
              }}
              onSyncWhop={async () => {
                const res = await apiSyncWhopBounties();
                await refreshState();
                return `Synced ${res.syncedCount} Whop Bounty(ies).`;
              }}
              onDisconnectWhop={async () => {
                await apiDisconnectWhop();
                await refreshState();
              }}
              onConnectGoogleDrive={async () => {
                const { authUrl } = await apiStartGoogleDriveOAuth();
                window.open(authUrl, '_blank', 'noopener,noreferrer');
              }}
              onConnectYouTube={async () => {
                const { authUrl } = await apiStartYouTubeOAuth();
                window.open(authUrl, '_blank', 'noopener,noreferrer');
              }}
              onCreateBounty={async (input) => {
                await apiCreateBounty(input);
                await refreshState();
              }}
              onToggleStatus={async (bountyId) => {
                const target = bounties.find((b) => b.id === bountyId);
                if (!target) return;
                await apiToggleBountyStatus(
                  bountyId,
                  target.status === 'active' ? 'paused' : 'active',
                );
                await refreshState();
              }}
              onAttachSource={async (bountyId, sourceInput) => {
                await apiAttachSourceAsset(bountyId, sourceInput);
                await refreshState();
                return `Attached Source Asset to Bounty (persisted in SQLite).`;
              }}
              onGenerateClips={async (bountyId, sourceAssetId) => {
                const { jobId } = await apiGenerateClips(bountyId, sourceAssetId);
                await refreshState();
                return `Queued durable 3×2 clip generation pipeline (${jobId}).`;
              }}
            />
          )}

          {active === 'channels' && (
            <ChannelsView
              channels={channels}
              providersStatus={providersStatus}
              onConnectContentRewards={async () => {
                const { authUrl } = await apiStartContentRewardsOAuth();
                window.open(authUrl, '_blank', 'noopener,noreferrer');
              }}
              onDisconnectContentRewards={async () => {
                await apiDisconnectContentRewards();
                await refreshState();
              }}
              onSyncContentRewards={async () => {
                const res = await apiSyncBounties();
                await refreshState();
                return `Synced ${res.syncedCount} Bounty(ies), archived ${res.archivedCount}, extracted ${res.extractedAssetsCount} Source Asset(s).`;
              }}
              onConnectWhop={async (apiKey, companyId) => {
                await apiConnectWhop(apiKey, companyId);
                await refreshState();
              }}
              onSyncWhop={async () => {
                const res = await apiSyncWhopBounties();
                await refreshState();
                return `Synced ${res.syncedCount} Whop Bounty(ies).`;
              }}
              onDisconnectWhop={async () => {
                await apiDisconnectWhop();
                await refreshState();
              }}
              onConnectGoogleDrive={async () => {
                const { authUrl } = await apiStartGoogleDriveOAuth();
                window.open(authUrl, '_blank', 'noopener,noreferrer');
              }}
              onConnectYouTube={async () => {
                const { authUrl } = await apiStartYouTubeOAuth();
                window.open(authUrl, '_blank', 'noopener,noreferrer');
              }}
              onCreateChannel={async (input) => {
                await apiCreateChannel(input);
                await refreshState();
              }}
              onToggleLinked={async (channelId) => {
                const target = channels.find((ch) => ch.id === channelId);
                if (!target) return;
                await apiToggleChannelLinked(
                  channelId,
                  !target.linkedToContentRewards,
                );
                await refreshState();
              }}
            />
          )}

          {active === 'jobs' && (
            <JobQueueView
              jobs={jobs}
              freeDiskBytes={freeDiskBytes}
              diskPaused={diskPaused}
              quota={quota}
              onRunCleanup={async () => {
                const res = await apiRunDiskCleanup();
                await refreshState();
                return res;
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
