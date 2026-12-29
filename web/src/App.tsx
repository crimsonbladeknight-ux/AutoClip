import { useMemo, useState } from 'react';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { DashboardView } from './views/DashboardView';
import { SplitStudioView } from './views/SplitStudioView';
import {
  AnalyticsView,
  BountiesView,
  ChannelsView,
  JobsView,
} from './views/WorkspaceViews';
import {
  DAILY_METRICS,
  INITIAL_BOUNTIES,
  INITIAL_CHANNELS,
  INITIAL_CLIPS,
  INITIAL_JOBS,
  INITIAL_PUBLICATIONS,
} from './data/store';
import type {
  Bounty,
  Channel,
  Clip,
  NavSection,
  Publication,
  WorkerJob,
} from './data/types';

export function App() {
  const [active, setActive] = useState<NavSection>('dashboard');
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState('');

  const [bounties, setBounties] = useState<Bounty[]>(INITIAL_BOUNTIES);
  const [channels, setChannels] = useState<Channel[]>(INITIAL_CHANNELS);
  const [clips, setClips] = useState<Clip[]>(INITIAL_CLIPS);
  const [publications, setPublications] =
    useState<Publication[]>(INITIAL_PUBLICATIONS);
  const [jobs, setJobs] = useState<WorkerJob[]>(INITIAL_JOBS);
  const [selectedClipId, setSelectedClipId] = useState<string>(
    INITIAL_CLIPS[0].id,
  );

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

  const handleAddComment = (
    clipId: string,
    versionId: string,
    text: string,
    timestampSec: number | null,
  ) => {
    setClips((prev) =>
      prev.map((c) =>
        c.id !== clipId
          ? c
          : {
              ...c,
              versions: c.versions.map((v) =>
                v.id !== versionId
                  ? v
                  : {
                      ...v,
                      revisionComments: [
                        ...v.revisionComments,
                        {
                          id: `rc_${Date.now()}`,
                          source: 'operator',
                          author: 'crimsonbladeknight-ux',
                          timestampSec,
                          text,
                          createdAt: 'Just now',
                        },
                      ],
                    },
              ),
            },
      ),
    );
  };

  const handleApplyChanges = (clipId: string, versionId: string) => {
    setClips((prev) =>
      prev.map((c) => {
        if (c.id !== clipId) return c;
        const base =
          c.versions.find((v) => v.id === versionId) ??
          c.versions[c.versions.length - 1];
        const nextNum = c.versions.length + 1;
        const newVer = {
          id: `${c.id}_v${nextNum}`,
          versionNumber: nextNum,
          parentVersionId: base.id,
          kind: 'targeted_revision' as const,
          status: 'pending_approval' as const,
          recipe: {
            ...base.recipe,
            startMs: base.recipe.startMs + 2000,
            hook: `Revised: ${base.recipe.hook}`,
          },
          changeSummary: `Patched from v${base.versionNumber}: applied Revision Comments (+2s trim, tighter hook).`,
          captionPreview: base.captionPreview,
          revisionComments: [],
        };
        return { ...c, versions: [...c.versions, newVer] };
      }),
    );
    setJobs((prev) => [
      {
        id: `job_${Date.now()}`,
        lane: 'render',
        label: `Remotion NVENC · targeted revision on ${clipId}`,
        status: 'done',
        detail: 'Patched Clip Recipe via Gemini & rendered 1080×1920 MP4',
        updatedAt: 'Just now',
      },
      ...prev,
    ]);
  };

  const handleRemakeClip = (clipId: string, versionId: string) => {
    setClips((prev) =>
      prev.map((c) => {
        if (c.id !== clipId) return c;
        const base =
          c.versions.find((v) => v.id === versionId) ??
          c.versions[c.versions.length - 1];
        const nextNum = c.versions.length + 1;
        const newVer = {
          id: `${c.id}_v${nextNum}`,
          versionNumber: nextNum,
          parentVersionId: base.id,
          kind: 'remake' as const,
          status: 'pending_approval' as const,
          recipe: {
            ...base.recipe,
            startMs: Math.max(0, base.recipe.startMs - 1000),
            preset: 'split-focus' as const,
            accentColor: '#6366F1',
            hook: 'Fresh angle: why clippers win here',
          },
          changeSummary: `Full Re-Make from v${base.versionNumber} (split-focus preset, same Clip lineage).`,
          captionPreview: ['FRESH ANGLE', 'WHY DAILY CLIPPERS', 'OUTPERFORM ADS'],
          revisionComments: [],
        };
        return { ...c, versions: [...c.versions, newVer] };
      }),
    );
  };

  const handleApproveAndPublish = (
    clipId: string,
    versionId: string,
    channelId: string,
    opts: { confirmCrossChannel: boolean; overrideUnlinked: boolean },
  ) => {
    const clip = clips.find((c) => c.id === clipId);
    const bounty = bounties.find((b) => b.id === clip?.bountyId);
    const channel = channels.find((ch) => ch.id === channelId);
    if (!clip || !bounty || !channel) {
      return { ok: false, message: 'Missing Clip, Bounty, or Channel.' };
    }
    if (bounty.status !== 'active') {
      return { ok: false, message: `Blocked: Bounty is ${bounty.status}.` };
    }
    if (
      publications.some(
        (p) => p.clipId === clipId && p.channelId === channelId,
      )
    ) {
      return {
        ok: false,
        message: `Hard-blocked: ${clip.title} is already published on ${channel.name}.`,
      };
    }
    if (
      publications.some(
        (p) => p.clipId === clipId && p.channelId !== channelId,
      ) &&
      !opts.confirmCrossChannel
    ) {
      return {
        ok: false,
        message: 'Confirm cross-Channel upload before publishing.',
      };
    }
    if (!channel.linkedToContentRewards && !opts.overrideUnlinked) {
      return {
        ok: false,
        message: `${channel.name} is not linked to Content Rewards.`,
      };
    }

    const ver = clip.versions.find((v) => v.id === versionId);
    const newPub: Publication = {
      id: `pub_${Date.now()}`,
      bountyId: bounty.id,
      clipId: clip.id,
      clipVersionId: versionId,
      channelId: channel.id,
      title: ver?.recipe.hook ?? clip.title,
      youtubeVideoId: bounty.prePostReview
        ? null
        : `yt_${Math.random().toString(36).slice(2, 9)}`,
      publishedAt: 'Just now',
      minutesSincePublish: 0,
      views: 0,
      estNetEarningsCents: 0,
      settledPayoutCents: 0,
      submissionStatus: bounty.prePostReview
        ? 'manual_handoff_required'
        : 'pending',
      reviewComment: bounty.prePostReview
        ? 'Exported approved MP4 for Pre-post Review.'
        : 'Auto-submitted via Content Rewards MCP within 30m window.',
      topViewerComment: null,
    };

    setPublications((prev) => [newPub, ...prev]);
    setClips((prev) =>
      prev.map((c) =>
        c.id !== clipId
          ? c
          : {
              ...c,
              status: 'published',
              versions: c.versions.map((v) =>
                v.id !== versionId
                  ? v
                  : {
                      ...v,
                      status: bounty.prePostReview ? 'approved' : 'published',
                    },
              ),
            },
      ),
    );
    setChannels((prev) =>
      prev.map((ch) =>
        ch.id !== channelId
          ? ch
          : { ...ch, uploadsToday: ch.uploadsToday + 1 },
      ),
    );
    setJobs((prev) => [
      {
        id: `job_${Date.now()}`,
        lane: 'submit_cr',
        label: `MCP create_my_submission · ${newPub.title}`,
        status: 'done',
        detail: `Uploaded to ${channel.handle} and submitted immediately (< 1m)`,
        updatedAt: 'Just now',
      },
      ...prev,
    ]);

    return {
      ok: true,
      message: bounty.prePostReview
        ? `Approved & exported MP4 for Pre-post Review.`
        : `Published to ${channel.handle} and auto-submitted to Content Rewards via MCP.`,
    };
  };

  const handleSynthesizeFromComments = (pub: Publication) => {
    const existing = clips.find((c) => c.id === pub.clipId);
    if (existing) {
      const nextNum = existing.versions.length + 1;
      setClips((prev) =>
        prev.map((c) =>
          c.id !== existing.id
            ? c
            : {
                ...c,
                versions: [
                  ...c.versions,
                  {
                    id: `${c.id}_v${nextNum}`,
                    versionNumber: nextNum,
                    parentVersionId: pub.clipVersionId,
                    kind: 'viewer_comment_revision',
                    status: 'pending_approval',
                    recipe: {
                      ...c.versions[0].recipe,
                      hook: 'Fixed audio & faster hook (from YT comments)',
                    },
                    changeSummary: `Synthesized from YouTube viewer comments on ${pub.youtubeVideoId}.`,
                    captionPreview: c.versions[0].captionPreview,
                    revisionComments: [
                      {
                        id: `rc_${Date.now()}`,
                        source: 'youtube_viewer',
                        author: 'Top YouTube Comment',
                        timestampSec: 6,
                        text: pub.topViewerComment ?? 'Viewer feedback applied',
                        createdAt: 'Just now',
                      },
                    ],
                  },
                ],
              },
        ),
      );
      setSelectedClipId(existing.id);
    }
    setActive('studio');
  };

  const handleGenerateClip = (bountyId: string, sourceUrl: string) => {
    const nextStart = 420000 + clips.length * 45000;
    const newId = `clip_${104 + clips.length}`;
    const newClip: Clip = {
      id: newId,
      bountyId,
      sourceAssetId: sourceUrl || 'src_manual',
      title: `Fresh Non-Duplicate Clip #${clips.length + 1}`,
      startMs: nextStart,
      endMs: nextStart + 34000,
      transcript: `Generated non-duplicate highlight segment #${clips.length + 1} passing both overlap and transcript checks.`,
      status: 'active',
      versions: [
        {
          id: `${newId}_v1`,
          versionNumber: 1,
          parentVersionId: null,
          kind: 'initial',
          status: 'pending_approval',
          recipe: {
            startMs: nextStart,
            endMs: nextStart + 34000,
            hook: 'Most creators overlook this',
            preset: 'bold-pop',
            accentColor: '#FACC15',
            fontSize: 'lg',
            showHookBanner: true,
          },
          changeSummary: 'Initial cut — bold-pop preset (dedup passed)',
          captionPreview: ['MOST CREATORS', 'OVERLOOK THIS', 'ONE LEVER'],
          revisionComments: [],
        },
        {
          id: `${newId}_v2`,
          versionNumber: 2,
          parentVersionId: null,
          kind: 'initial',
          status: 'pending_approval',
          recipe: {
            startMs: nextStart,
            endMs: nextStart + 33000,
            hook: 'Here is the real shortcut',
            preset: 'clean-box',
            accentColor: '#0EA5E9',
            fontSize: 'md',
            showHookBanner: true,
          },
          changeSummary: 'Initial variant — clean-box preset',
          captionPreview: ['THE REAL SHORTCUT', 'FOR DAILY', 'CONTENT REWARDS'],
          revisionComments: [],
        },
      ],
    };
    setClips((prev) => [newClip, ...prev]);
    setSelectedClipId(newClip.id);
    return `Generated ${newClip.title} with 2 initial Clip Versions (passed >30% overlap & >0.75 transcript dedup).`;
  };

  // Apply search query across lists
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
        pendingApprovalCount={pendingApprovalCount}
        runningJobsCount={runningJobsCount}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          active={active}
          onToggleSidebar={() => setCollapsed((c) => !c)}
          search={search}
          onSearchChange={setSearch}
          onNavigate={setActive}
          urgentAlerts={urgentAlerts}
        />

        <main className="mx-auto w-full max-w-[1360px] flex-1 px-6 py-6">
          {active === 'dashboard' && (
            <DashboardView
              publications={visiblePublications}
              channels={channels}
              clips={visibleClips}
              dailyMetrics={DAILY_METRICS}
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
              onAddComment={handleAddComment}
              onApplyChanges={handleApplyChanges}
              onRemakeClip={handleRemakeClip}
              onApproveAndPublish={handleApproveAndPublish}
            />
          )}

          {active === 'analytics' && (
            <AnalyticsView
              publications={visiblePublications}
              bounties={bounties}
              channels={channels}
              onSynthesizeFromComments={handleSynthesizeFromComments}
            />
          )}

          {active === 'bounties' && (
            <BountiesView
              bounties={visibleBounties}
              onToggleStatus={(bountyId) =>
                setBounties((prev) =>
                  prev.map((b) =>
                    b.id !== bountyId
                      ? b
                      : {
                          ...b,
                          status: b.status === 'active' ? 'paused' : 'active',
                        },
                  ),
                )
              }
              onGenerateClip={handleGenerateClip}
            />
          )}

          {active === 'channels' && (
            <ChannelsView
              channels={channels}
              onToggleLinked={(channelId) =>
                setChannels((prev) =>
                  prev.map((ch) =>
                    ch.id !== channelId
                      ? ch
                      : {
                          ...ch,
                          linkedToContentRewards: !ch.linkedToContentRewards,
                        },
                  ),
                )
              }
            />
          )}

          {active === 'jobs' && <JobsView jobs={jobs} />}
        </main>
      </div>
    </div>
  );
}
