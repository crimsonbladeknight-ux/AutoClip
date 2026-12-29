import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  ExternalLink,
  MessageSquarePlus,
  Pause,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import { HotspotTimelinePanel } from '../components/HotspotTimelinePanel';
import { Select } from '../components/Select';
import type {
  Bounty,
  Channel,
  Clip,
  ClipVersion,
  Publication,
} from '../data/types';

interface SplitStudioViewProps {
  bounties: Bounty[];
  channels: Channel[];
  clips: Clip[];
  publications: Publication[];
  selectedClipId: string;
  onSelectClip: (clipId: string) => void;
  onAddComment: (
    clipId: string,
    versionId: string,
    text: string,
    timestampSec: number | null,
  ) => void;
  onApplyChanges: (clipId: string, versionId: string) => void;
  onRemakeClip: (clipId: string, versionId: string) => void;
  onRejectClip: (clipId: string) => void;
  onApproveAndPublish: (
    clipId: string,
    versionId: string,
    channelId: string,
    opts: { confirmCrossChannel: boolean; overrideUnlinked: boolean },
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  searchActive?: boolean;
  onClearSearch?: () => void;
  plannedBountyId?: string;
  plannedSourceAssetId?: string;
  onGenerateClips?: (bountyId: string, sourceAssetId: string) => Promise<string>;
}

function fmtSec(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = String(s % 60).padStart(2, '0');
  return `${m}:${r}`;
}

export function SplitStudioView({
  bounties,
  channels,
  clips,
  publications,
  selectedClipId,
  onSelectClip,
  onAddComment,
  onApplyChanges,
  onRemakeClip,
  onRejectClip,
  onApproveAndPublish,
  searchActive,
  onClearSearch,
  plannedBountyId,
  plannedSourceAssetId,
  onGenerateClips,
}: SplitStudioViewProps) {
  const [bountyFilter, setBountyFilter] = useState<string>('all');
  const [playing, setPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(4);
  const [commentText, setCommentText] = useState('');
  const [includeTimestamp, setIncludeTimestamp] = useState(true);
  const [targetChannelId, setTargetChannelId] = useState(channels[0]?.id ?? '');
  const [confirmCrossChannel, setConfirmCrossChannel] = useState(false);
  const [overrideUnlinked, setOverrideUnlinked] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'ok' | 'err';
    text: string;
  } | null>(null);

  const filteredClips = useMemo(
    () =>
      bountyFilter === 'all'
        ? clips
        : clips.filter((c) => c.bountyId === bountyFilter),
    [clips, bountyFilter],
  );

  const activeClip =
    filteredClips.find((c) => c.id === selectedClipId) ??
    filteredClips[0] ??
    clips[0];

  const [leftVersionIdx, setLeftVersionIdx] = useState(0);
  const [rightVersionIdx, setRightVersionIdx] = useState(1);
  const [focusedSide, setFocusedSide] = useState<'left' | 'right'>('left');
  const leftVideoRef = useRef<HTMLVideoElement | null>(null);
  const rightVideoRef = useRef<HTMLVideoElement | null>(null);

  const clipDurationSec = activeClip
    ? Math.max(1, Math.round((activeClip.endMs - activeClip.startMs) / 1000))
    : 35;

  // Synchronized play/pause across both real <video> elements
  useEffect(() => {
    const vids = [leftVideoRef.current, rightVideoRef.current].filter(
      (el): el is HTMLVideoElement => el !== null,
    );
    if (playing) {
      for (const v of vids) {
        void v.play().catch(() => undefined);
      }
      const id = window.setInterval(() => {
        const primary = vids[0];
        if (primary && Number.isFinite(primary.currentTime)) {
          setPlayheadSec(Math.floor(primary.currentTime));
        } else {
          setPlayheadSec((prev) => (prev >= clipDurationSec ? 0 : prev + 1));
        }
      }, 500);
      return () => window.clearInterval(id);
    } else {
      for (const v of vids) {
        v.pause();
      }
    }
  }, [playing, clipDurationSec]);

  // Reset playhead when switching clips
  useEffect(() => {
    setPlayheadSec(0);
    setPlaying(false);
  }, [activeClip?.id]);

  // Operate-mode keyboard shortcuts: Space (play/pause), J/K (clip queue), 1/2 (focus pane)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName ?? '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === '1') {
        setFocusedSide('left');
      } else if (e.key === '2' && activeClip && activeClip.versions.length > 1) {
        setFocusedSide('right');
      } else if ((e.key === 'j' || e.key === 'k') && filteredClips.length > 1 && activeClip) {
        const idx = filteredClips.findIndex((c) => c.id === activeClip.id);
        if (idx === -1) return;
        const nextIdx =
          e.key === 'j'
            ? (idx + 1) % filteredClips.length
            : (idx - 1 + filteredClips.length) % filteredClips.length;
        const next = filteredClips[nextIdx];
        onSelectClip(next.id);
        setLeftVersionIdx(0);
        setRightVersionIdx(Math.min(1, next.versions.length - 1));
        setFocusedSide('left');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeClip, filteredClips, onSelectClip]);

  if (!activeClip) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Clip Studio
          </h1>
          <p className="mt-0.5 text-[13px] text-[#525C6E]">
            Inspect Source Asset hotspots, generate non-duplicate 9:16 Clip Versions, leave Revision Comments, and approve for YouTube Shorts.
          </p>
        </div>
        {onGenerateClips && (
          <HotspotTimelinePanel
            bounties={bounties}
            initialBountyId={plannedBountyId}
            initialSourceAssetId={plannedSourceAssetId}
            onGenerateClips={onGenerateClips}
          />
        )}
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-10 text-center shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <p className="text-[13px] text-[#525C6E]">
            {searchActive
              ? 'No Clips match your current search filter.'
              : 'No Clips generated yet. Go to Bounties to attach a Source Asset and generate Clip Versions.'}
          </p>
          {searchActive && onClearSearch && (
            <button
              type="button"
              onClick={onClearSearch}
              className="mt-3 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12px] font-medium text-[#111827] hover:bg-[#F9FAFB]"
            >
              Clear search
            </button>
          )}
        </div>
      </div>
    );
  }

  const bounty = bounties.find((b) => b.id === activeClip.bountyId);
  const versions = activeClip.versions;
  const leftVer: ClipVersion =
    versions[Math.min(leftVersionIdx, versions.length - 1)] ?? versions[0];
  const rightVer: ClipVersion | undefined =
    versions.length > 1
      ? versions[Math.min(rightVersionIdx, versions.length - 1)]
      : undefined;
  const focusedVer =
    focusedSide === 'right' && rightVer ? rightVer : leftVer;

  const selectedChannel = channels.find((c) => c.id === targetChannelId);
  const sameChannelPub = publications.find(
    (p) => p.clipId === activeClip.id && p.channelId === targetChannelId,
  );
  const otherChannelPub = publications.find(
    (p) => p.clipId === activeClip.id && p.channelId !== targetChannelId,
  );

  const canPublish =
    activeClip.status !== 'rejected' &&
    bounty?.status === 'active' &&
    focusedVer.status === 'pending_approval' &&
    !sameChannelPub &&
    (!otherChannelPub || confirmCrossChannel) &&
    (selectedChannel?.linkedToContentRewards || overrideUnlinked);

  const recipeDiffs: string[] = [];
  if (rightVer && leftVer.id !== rightVer.id) {
    if (leftVer.recipe.preset !== rightVer.recipe.preset) {
      recipeDiffs.push(`Preset: ${leftVer.recipe.preset} → ${rightVer.recipe.preset}`);
    }
    const leftDur = Math.round((leftVer.recipe.endMs - leftVer.recipe.startMs) / 1000);
    const rightDur = Math.round((rightVer.recipe.endMs - rightVer.recipe.startMs) / 1000);
    if (leftDur !== rightDur || leftVer.recipe.startMs !== rightVer.recipe.startMs) {
      recipeDiffs.push(`Trim: ${leftDur}s → ${rightDur}s`);
    }
    if (leftVer.recipe.hook !== rightVer.recipe.hook) {
      recipeDiffs.push('Hook updated');
    }
    if (leftVer.recipe.accentColor !== rightVer.recipe.accentColor) {
      recipeDiffs.push('Accent color changed');
    }
  }

  const handleSubmitComment = () => {
    const trimmed = commentText.trim();
    if (!trimmed) return;
    onAddComment(
      activeClip.id,
      focusedVer.id,
      trimmed,
      includeTimestamp ? playheadSec : null,
    );
    setCommentText('');
    setFeedback({
      tone: 'ok',
      text: `Saved Revision Comment on v${focusedVer.versionNumber}. Click Apply Changes to render v${versions.length + 1}.`,
    });
  };

  const handleApplyChanges = () => {
    if (commentText.trim()) {
      onAddComment(
        activeClip.id,
        focusedVer.id,
        commentText.trim(),
        includeTimestamp ? playheadSec : null,
      );
      setCommentText('');
    }
    onApplyChanges(activeClip.id, focusedVer.id);
    setRightVersionIdx(versions.length);
    setFocusedSide('right');
    setFeedback({
      tone: 'ok',
      text: `Rendered immutable v${versions.length + 1} from v${focusedVer.versionNumber} (prior versions preserved).`,
    });
  };

  const handleRemake = () => {
    onRemakeClip(activeClip.id, focusedVer.id);
    setRightVersionIdx(versions.length);
    setFocusedSide('right');
    setFeedback({
      tone: 'ok',
      text: `Re-made Clip as v${versions.length + 1} (same Clip lineage, fresh framing & hook).`,
    });
  };

  const handlePublish = async () => {
    const res = await onApproveAndPublish(
      activeClip.id,
      focusedVer.id,
      targetChannelId,
      { confirmCrossChannel, overrideUnlinked },
    );
    setFeedback({ tone: res.ok ? 'ok' : 'err', text: res.message });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Clip Studio
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Compare 9:16 Clip Versions side-by-side, leave Revision Comments, apply targeted edits or re-makes, and approve for YouTube Shorts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Select
            value={bountyFilter}
            onChange={setBountyFilter}
            ariaLabel="Filter by Bounty"
            size="sm"
            menuAlign="right"
            menuMinWidth={210}
            options={[
              { value: 'all', label: `All Bounties (${clips.length} clips)` },
              ...bounties.map((b) => ({
                value: b.id,
                label: b.name,
              })),
            ]}
          />
        </div>
      </div>

      {onGenerateClips && (
        <HotspotTimelinePanel
          bounties={bounties}
          initialBountyId={plannedBountyId ?? activeClip.bountyId}
          initialSourceAssetId={plannedSourceAssetId ?? activeClip.sourceAssetId}
          onGenerateClips={onGenerateClips}
        />
      )}

      {feedback && (
        <div
          className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-[13px] ${
            feedback.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[12px] font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 3-pane Variant A Split Studio */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left rail: Bounty / Clip list */}
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] xl:col-span-3">
          <div className="mb-2.5 flex items-center justify-between px-1">
            <h2 className="text-[13px] font-semibold text-[#111827]">
              Clip Queue
            </h2>
            <span className="tabular-nums text-[11px] text-[#6B7280]">
              {filteredClips.length} items
            </span>
          </div>
          <div className="space-y-1.5">
            {filteredClips.map((c) => {
              const clipBounty = bounties.find((b) => b.id === c.bountyId);
              const isSelected = c.id === activeClip.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onSelectClip(c.id);
                    setLeftVersionIdx(0);
                    setRightVersionIdx(Math.min(1, c.versions.length - 1));
                    setFocusedSide('left');
                  }}
                  className={`w-full rounded-lg border p-2.5 text-left transition-colors ${
                    isSelected
                      ? 'border-indigo-300 bg-indigo-50/60'
                      : 'border-[#E5E7EB] bg-white hover:bg-[#F9FAFB]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-2 text-[12.5px] font-semibold text-[#111827]">
                      {c.title}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                        c.status === 'published'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {c.status === 'published' ? 'Published' : `${c.versions.length}v`}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-[#6B7280]">
                    <span className="truncate">{clipBounty?.brand}</span>
                    <span className="tabular-nums">
                      {fmtSec(c.startMs)}–{fmtSec(c.endMs)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Center stage: 2-up synchronized 9:16 comparison desk */}
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] xl:col-span-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#111827]">
                {activeClip.title}
              </h2>
              <p className="text-[12px] text-[#6B7280]">
                {bounty?.name} · {versions.length} immutable Clip Version(s)
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1.5 text-[12px] font-medium text-[#111827] hover:bg-[#F3F4F6]"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {playing ? 'Pause sync' : 'Sync play'}
            </button>
          </div>

          {/* Synchronized scrub bar */}
          <div className="mb-3 flex items-center gap-3 rounded-lg bg-[#F9FAFB] px-3 py-2">
            <span className="tabular-nums text-[11px] font-medium text-[#374151]">
              {fmtSec(playheadSec * 1000)}
            </span>
            <input
              type="range"
              min={0}
              max={clipDurationSec}
              value={Math.min(playheadSec, clipDurationSec)}
              onChange={(e) => setPlayheadSec(Number(e.target.value))}
              aria-label="Synchronized playhead"
              className="h-1.5 flex-1 accent-indigo-600"
            />
            <span className="tabular-nums text-[11px] text-[#525C6E]">
              {fmtSec(clipDurationSec * 1000)}
            </span>
          </div>

          {recipeDiffs.length > 0 && rightVer && (
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-[#525C6E]">
                Diff v{leftVer.versionNumber}→v{rightVer.versionNumber}:
              </span>
              {recipeDiffs.map((d) => (
                <span
                  key={d}
                  className="rounded-full border border-indigo-200 bg-indigo-50/70 px-2 py-0.5 text-[11px] font-medium text-indigo-800"
                >
                  {d}
                </span>
              ))}
            </div>
          )}

          {/* 2-up 9:16 preview frames */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[
              {
                side: 'left' as const,
                ver: leftVer,
                idx: leftVersionIdx,
                setIdx: setLeftVersionIdx,
              },
              ...(rightVer
                ? [
                    {
                      side: 'right' as const,
                      ver: rightVer,
                      idx: rightVersionIdx,
                      setIdx: setRightVersionIdx,
                    },
                  ]
                : []),
            ].map(({ side, ver, idx, setIdx }) => {
              const isFocused = focusedSide === side;
              const captionLine =
                ver.captionPreview[playheadSec % ver.captionPreview.length] ??
                ver.captionPreview[0];
              return (
                <div
                  key={side}
                  onClick={() => setFocusedSide(side)}
                  className={`cursor-pointer rounded-xl border p-2.5 transition-colors ${
                    isFocused
                      ? 'border-indigo-500 bg-indigo-50/30 ring-1 ring-indigo-500/20'
                      : 'border-[#E5E7EB] bg-white hover:border-[#D1D5DB]'
                  }`}
                >
                  <div className="mb-2 flex items-center justify-between gap-1.5">
                    <Select
                      value={String(idx)}
                      onChange={(val) => setIdx(Number(val))}
                      ariaLabel={`Select ${side} version`}
                      size="xs"
                      stopPropagation
                      menuMinWidth={168}
                      options={versions.map((v, i) => ({
                        value: String(i),
                        label: `v${v.versionNumber} (${v.recipe.preset})`,
                      }))}
                    />
                    <span
                      className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        ver.status === 'published'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-indigo-50 text-indigo-700'
                      }`}
                    >
                      {ver.status === 'pending_approval' ? 'pending' : ver.status.replace('_', ' ')}
                    </span>
                  </div>

                  {/* 9:16 real MP4 video player (local or Google Drive cloud stream) */}
                  <div className="relative flex aspect-[9/16] flex-col justify-between overflow-hidden rounded-lg bg-[#111827] text-white">
                    {ver.status !== 'rendering' &&
                    ver.status !== 'render_failed' &&
                    (ver.videoPath || ver.cloudStorageKey) ? (
                      <video
                        ref={side === 'left' ? leftVideoRef : rightVideoRef}
                        key={ver.id}
                        src={`/media/versions/${encodeURIComponent(ver.id)}`}
                        controls
                        playsInline
                        preload="metadata"
                        onClick={(e) => e.stopPropagation()}
                        onTimeUpdate={(e) => {
                          if (focusedSide === side) {
                            setPlayheadSec(Math.floor(e.currentTarget.currentTime));
                          }
                        }}
                        className="h-full w-full bg-black object-contain"
                      />
                    ) : (
                      <div className="flex h-full flex-col justify-between p-3">
                        <div className="flex items-center justify-between text-[10px] text-gray-300">
                          <span className="rounded bg-white/10 px-1.5 py-0.5 font-medium">
                            {ver.recipe.preset}
                          </span>
                          <span className="tabular-nums">
                            {fmtSec(ver.recipe.startMs)}–{fmtSec(ver.recipe.endMs)}
                          </span>
                        </div>

                        {ver.recipe.showHookBanner && (
                          <div className="rounded-md bg-white/95 px-2 py-1 text-center text-[11px] font-bold text-[#111827] shadow-sm">
                            {ver.recipe.hook}
                          </div>
                        )}

                        <div className="my-auto text-center">
                          {ver.status === 'rendering' ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/20 px-2.5 py-1 text-[11px] font-semibold text-indigo-200">
                              <RefreshCw className="h-3 w-3 animate-spin" />
                              Rendering MP4…
                            </span>
                          ) : ver.status === 'render_failed' ? (
                            <span className="inline-block rounded bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-200">
                              Render failed
                            </span>
                          ) : (
                            <span
                              className="inline-block rounded px-2 py-1 text-[13px] font-extrabold tracking-tight"
                              style={{
                                color:
                                  ver.recipe.preset === 'clean-box'
                                    ? '#111827'
                                    : ver.recipe.accentColor,
                                backgroundColor:
                                  ver.recipe.preset === 'clean-box'
                                    ? '#FFFFFF'
                                    : 'rgba(0,0,0,0.45)',
                              }}
                            >
                              {captionLine}
                            </span>
                          )}
                        </div>

                        <div className="text-center text-[10px] text-gray-400">
                          1080×1920 · {ver.kind.replace('_', ' ')}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="truncate text-[11.5px] leading-snug text-[#4B5563]">
                      {ver.changeSummary}
                    </p>
                    {ver.cloudStorageUrl && (
                      <a
                        href={ver.cloudStorageUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-700"
                      >
                        Drive
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right drawer: Revision Comments + Channel Approval */}
        <div className="flex flex-col gap-4 xl:col-span-4">
          {/* Revision Comments panel */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-[#111827]">
                Revision Comments · v{focusedVer.versionNumber}
              </h2>
              <span className="text-[11px] font-medium text-indigo-700">
                Selected: {focusedSide}
              </span>
            </div>

            <div className="mb-3 max-h-40 space-y-2 overflow-y-auto pr-1">
              {focusedVer.revisionComments.length === 0 ? (
                <p className="rounded-lg bg-[#F9FAFB] p-3 text-[12px] text-[#6B7280]">
                  No Revision Comments on v{focusedVer.versionNumber} yet. Add feedback below to patch the Clip Recipe or trigger a full Re-Make.
                </p>
              ) : (
                focusedVer.revisionComments.map((cm) => (
                  <div
                    key={cm.id}
                    className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-2.5 text-[12px]"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#111827]">
                        {cm.source === 'youtube_viewer'
                          ? 'YouTube Viewer'
                          : cm.author}
                      </span>
                      <span className="tabular-nums flex items-center gap-1.5 text-[11px] text-[#525C6E]">
                        {cm.timestampSec != null && (
                          <button
                            type="button"
                            onClick={() => {
                              setPlayheadSec(Math.min(cm.timestampSec!, clipDurationSec));
                              setPlaying(false);
                            }}
                            title="Jump playhead to timestamp"
                            className="rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            @ {fmtSec(cm.timestampSec * 1000)}
                          </button>
                        )}
                        {cm.createdAt}
                      </span>
                    </div>
                    <p className="text-[#374151]">{cm.text}</p>
                  </div>
                ))
              )}
            </div>

            <textarea
              rows={2}
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && bounty?.status === 'active') {
                  e.preventDefault();
                  handleApplyChanges();
                }
              }}
              placeholder="e.g. Trim first 2s, sharper hook... (Ctrl+Enter to apply)"
              className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-2.5 text-[12.5px] text-[#111827] placeholder-[#525C6E] focus:border-indigo-500 focus:bg-white"
            />

            <div className="mt-2 flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-[11.5px] text-[#4B5563]">
                <input
                  type="checkbox"
                  checked={includeTimestamp}
                  onChange={(e) => setIncludeTimestamp(e.target.checked)}
                  className="rounded border-[#D1D5DB] accent-indigo-600"
                />
                Tag playhead (0:{String(playheadSec).padStart(2, '0')})
              </label>
              <button
                type="button"
                onClick={handleSubmitComment}
                disabled={!commentText.trim()}
                className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#374151] hover:bg-[#F9FAFB] disabled:opacity-40"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                Save note
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleApplyChanges}
                disabled={
                  bounty?.status !== 'active' ||
                  (!commentText.trim() &&
                    focusedVer.revisionComments.length === 0)
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#6366F1] px-3 py-2 text-[12px] font-semibold text-white hover:bg-indigo-600 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Apply Changes
              </button>
              <button
                type="button"
                onClick={handleRemake}
                disabled={bounty?.status !== 'active'}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-[12px] font-semibold text-[#111827] hover:bg-[#F9FAFB] disabled:opacity-40"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Re-Make Clip
              </button>
            </div>
          </div>

          {/* Channel & Approval Guard panel */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <h2 className="mb-2.5 text-[14px] font-semibold text-[#111827]">
              Approve &amp; Publish · v{focusedVer.versionNumber}
            </h2>

            <label className="mb-1 block text-[12px] font-medium text-[#4B5563]">
              Target YouTube Channel
            </label>
            <Select
              value={targetChannelId}
              onChange={(val) => {
                setTargetChannelId(val);
                setConfirmCrossChannel(false);
                setOverrideUnlinked(false);
              }}
              ariaLabel="Target YouTube Channel"
              placeholder="No channels connected"
              size="md"
              className="mb-3 w-full"
              menuMinWidth={240}
              options={channels.map((ch) => ({
                value: ch.id,
                label: `${ch.name} (${ch.handle})`,
                hint: ch.linkedToContentRewards ? 'CR Linked' : 'Not Linked',
              }))}
            />

            {/* Live Pre-Upload Guards */}
            <div className="mb-3 space-y-2">
              {bounty?.status !== 'active' && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-[12px] text-red-800">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Bounty is <strong>{bounty?.status}</strong>. Uploads are halted until active.
                  </span>
                </div>
              )}

              {sameChannelPub && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-[12px] text-red-800">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Hard-blocked: this Clip was already published to{' '}
                    <strong>{selectedChannel?.name}</strong>.
                  </span>
                </div>
              )}

              {otherChannelPub && !sameChannelPub && (
                <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[12px] text-amber-900">
                  <input
                    type="checkbox"
                    checked={confirmCrossChannel}
                    onChange={(e) => setConfirmCrossChannel(e.target.checked)}
                    className="mt-0.5 accent-amber-600"
                  />
                  <span>
                    Already published on another Channel. Confirm cross-Channel upload (Content Rewards allows 1 campaign per post).
                  </span>
                </label>
              )}

              {selectedChannel && !selectedChannel.linkedToContentRewards && (
                <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[12px] text-amber-900">
                  <input
                    type="checkbox"
                    checked={overrideUnlinked}
                    onChange={(e) => setOverrideUnlinked(e.target.checked)}
                    className="mt-0.5 accent-amber-600"
                  />
                  <span>
                    <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                    {selectedChannel.name} is not marked linked in Content Rewards. Override manually?
                  </span>
                </label>
              )}
            </div>

            <button
              type="button"
              onClick={handlePublish}
              disabled={!canPublish}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#111827] px-4 py-2.5 text-[13px] font-semibold text-white hover:bg-[#1F2937] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {bounty?.prePostReview ? (
                <>
                  <Send className="h-4 w-4" />
                  Approve &amp; Export MP4 (Pre-post Draft)
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4" />
                  Approve, Upload &amp; Auto-Submit (30m)
                </>
              )}
            </button>

            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#525C6E]">
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                Auto-submits via CR MCP (&lt;30m)
              </span>
              {activeClip.status !== 'published' && activeClip.status !== 'rejected' && (
                <button
                  type="button"
                  onClick={() => {
                    onRejectClip(activeClip.id);
                    setFeedback({
                      tone: 'err',
                      text: `Rejected ${activeClip.title} (locked against further renders or uploads).`,
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                >
                  <Ban className="h-3 w-3" />
                  Reject Clip
                </button>
              )}
            </div>
            <div className="mt-2 border-t border-[#F3F4F6] pt-2 text-[11px] text-[#525C6E]">
              Shortcuts: <kbd className="rounded border border-[#E5E7EB] bg-[#F9FAFB] px-1">Space</kbd> play ·{' '}
              <kbd className="rounded border border-[#E5E7EB] bg-[#F9FAFB] px-1">J</kbd>/
              <kbd className="rounded border border-[#E5E7EB] bg-[#F9FAFB] px-1">K</kbd> clips ·{' '}
              <kbd className="rounded border border-[#E5E7EB] bg-[#F9FAFB] px-1">1</kbd>/
              <kbd className="rounded border border-[#E5E7EB] bg-[#F9FAFB] px-1">2</kbd> compare panes
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
