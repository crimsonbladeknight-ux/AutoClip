import { useEffect, useState } from 'react';
import {
  Ban,
  Flame,
  Pin,
  RefreshCw,
  Sparkles,
  ThumbsUp,
} from 'lucide-react';
import {
  apiExtractSourceHotspots,
  apiGetSourceHotspots,
  apiPatchHotspot,
} from '../data/api';
import type { Bounty, SourceHotspot } from '../data/types';
import { Select } from './Select';

interface HotspotTimelinePanelProps {
  bounties: Bounty[];
  initialBountyId?: string;
  initialSourceAssetId?: string;
  onGenerateClips: (bountyId: string, sourceAssetId: string) => Promise<string>;
}

function fmtSec(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = String(s % 60).padStart(2, '0');
  return `${m}:${r}`;
}

function isVideoSourceUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  return /(?:youtube\.com\/(?:watch|shorts|live)|youtu\.be\/|\.(?:mp4|mov|mkv|webm)(?:\?|$))/i.test(
    raw,
  );
}

function formatSourceAssetLabel(asset: Bounty['sourceAssets'][number]): string {
  const raw = (asset.url || asset.title || '').trim();
  const ytMatch = raw.match(
    /(?:youtu\.be\/|youtube\.com\/(?:watch\?.*?v=|shorts\/|live\/))([A-Za-z0-9_-]{6,})/,
  );
  if (ytMatch) {
    const cleanTitle =
      asset.title && !/^https?:\/\//i.test(asset.title) && asset.title !== raw
        ? asset.title
        : ytMatch[1];
    return `YouTube · ${cleanTitle}`;
  }
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      const host = u.hostname.replace(/^www\./, '');
      const path = u.pathname === '/' ? '' : u.pathname;
      return `Web link · ${host}${path}`;
    } catch {
      return raw;
    }
  }
  if (raw) {
    const file = raw.split(/[\\/]/).pop() || raw;
    return `Local · ${file}`;
  }
  return asset.id;
}

const SIGNAL_STYLES: Record<
  SourceHotspot['signalType'],
  { dot: string; badge: string; label: string }
> = {
  comment_cluster: {
    dot: 'bg-indigo-600',
    badge: 'bg-indigo-50 text-indigo-700',
    label: 'Comment cluster',
  },
  heatmap: {
    dot: 'bg-amber-500',
    badge: 'bg-amber-50 text-amber-800',
    label: 'Most replayed',
  },
  hybrid: {
    dot: 'bg-emerald-600',
    badge: 'bg-emerald-50 text-emerald-700',
    label: 'Hybrid hotspot',
  },
};

export function HotspotTimelinePanel({
  bounties,
  initialBountyId,
  initialSourceAssetId,
  onGenerateClips,
}: HotspotTimelinePanelProps) {
  const allAssets = bounties.flatMap((b) =>
    b.sourceAssets.map((a) => ({ bounty: b, asset: a })),
  );

  const preferredInitialAssetId = (() => {
    if (initialSourceAssetId) return initialSourceAssetId;
    const scoped = initialBountyId
      ? bounties.find((b) => b.id === initialBountyId)?.sourceAssets ?? []
      : allAssets.map((e) => e.asset);
    const firstVideo = scoped.find((a) => isVideoSourceUrl(a.url || a.title));
    return firstVideo?.id || scoped[0]?.id || allAssets[0]?.asset.id || '';
  })();

  const [selectedAssetId, setSelectedAssetId] = useState<string>(
    preferredInitialAssetId,
  );
  const [hotspots, setHotspots] = useState<SourceHotspot[]>([]);
  const [activeHotspotId, setActiveHotspotId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (initialSourceAssetId) {
      setSelectedAssetId(initialSourceAssetId);
    }
  }, [initialSourceAssetId]);

  const currentEntry =
    allAssets.find((e) => e.asset.id === selectedAssetId) ?? allAssets[0];

  useEffect(() => {
    if (!currentEntry) {
      setHotspots([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    apiGetSourceHotspots(currentEntry.asset.id)
      .then((res) => {
        if (!cancelled) setHotspots(res.hotspots);
      })
      .catch(() => {
        if (!cancelled) setHotspots([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentEntry?.asset.id]);

  if (!currentEntry) {
    return null;
  }

  const totalDurationSec = Math.max(
    60,
    currentEntry.asset.durationSec || 0,
    ...hotspots.map((h) => h.endSec + 10),
  );

  const handleExtract = async () => {
    setExtracting(true);
    setNotice(null);
    try {
      const res = await apiExtractSourceHotspots(currentEntry.asset.id);
      setHotspots(res.hotspots);
      setNotice(`Extracted ${res.hotspots.length} hotspot(s) from source engagement signals.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setExtracting(false);
    }
  };

  const handleToggle = async (
    h: SourceHotspot,
    patch: { pinned?: boolean; excluded?: boolean },
  ) => {
    const updated = await apiPatchHotspot(h.id, patch);
    setHotspots((prev) => prev.map((x) => (x.id === h.id ? updated : x)));
  };

  return (
    <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Flame className="h-4 w-4 text-indigo-600" />
          <h2 className="text-[14px] font-semibold text-[#111827]">
            Source Asset Hotspot Timeline
          </h2>
          <span className="tabular-nums text-[11.5px] text-[#6B7280]">
            ({hotspots.length} detected)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={currentEntry.asset.id}
            onChange={setSelectedAssetId}
            ariaLabel="Select Source Asset"
            size="sm"
            className="max-w-[280px]"
            menuMinWidth={280}
            options={allAssets.map(({ bounty, asset }) => ({
              value: asset.id,
              group: bounty.name,
              label: formatSourceAssetLabel(asset),
            }))}
          />

          <button
            type="button"
            disabled={extracting}
            onClick={() => void handleExtract()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-[12px] font-medium text-[#111827] hover:bg-[#F9FAFB] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${extracting ? 'animate-spin' : ''}`}
            />
            {extracting ? 'Extracting...' : 'Extract Hotspots'}
          </button>

          <button
            type="button"
            disabled={currentEntry.bounty.status !== 'active'}
            onClick={async () => {
              try {
                const msg = await onGenerateClips(
                  currentEntry.bounty.id,
                  currentEntry.asset.id,
                );
                setNotice(msg);
              } catch (err) {
                setNotice(err instanceof Error ? err.message : String(err));
              }
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#6366F1] px-3 text-[12px] font-semibold text-white hover:bg-indigo-600 disabled:opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Generate Clips (3×2)
          </button>
        </div>
      </div>

      {notice && (
        <div className="mt-2.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-[12px] text-indigo-900">
          {notice}
        </div>
      )}

      {/* Timeline bar with color-coded clickable markers */}
      <div className="mt-3">
        <div className="relative h-6 w-full rounded-lg bg-[#F3F4F6]">
          {hotspots.map((h) => {
            const leftPct = Math.min(96, (h.startSec / totalDurationSec) * 100);
            const widthPct = Math.max(
              2,
              ((h.endSec - h.startSec) / totalDurationSec) * 100,
            );
            const style = SIGNAL_STYLES[h.signalType];
            const isSelected = activeHotspotId === h.id;
            return (
              <button
                key={h.id}
                type="button"
                onClick={() => setActiveHotspotId(h.id)}
                title={`${fmtSec(h.startSec)}–${fmtSec(h.endSec)} · ${style.label} (score ${h.score.toFixed(1)})`}
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                className={`absolute top-1 h-4 rounded-sm transition-opacity ${
                  style.dot
                } ${h.excluded ? 'opacity-25' : 'opacity-90 hover:opacity-100'} ${
                  isSelected ? 'ring-2 ring-[#111827] ring-offset-1' : ''
                }`}
              />
            );
          })}
        </div>
        <div className="mt-1 flex items-center justify-between text-[11px] text-[#6B7280]">
          <span className="tabular-nums">0:00</span>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-indigo-600" />
              Comment cluster
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              Heatmap
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-600" />
              Hybrid
            </span>
          </div>
          <span className="tabular-nums">{fmtSec(totalDurationSec)}</span>
        </div>
      </div>

      {/* Top hotspots list with Pin / Exclude toggles */}
      {loading ? (
        <p className="mt-3 text-[12px] text-[#6B7280]">Loading hotspots...</p>
      ) : hotspots.length === 0 ? (
        <p className="mt-3 text-[12px] text-[#6B7280]">
          No hotspots extracted yet. Click <strong>Extract Hotspots</strong> to scan top YouTube timestamp comments and heatmap peaks before generating clips.
        </p>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {hotspots.slice(0, 6).map((h) => {
            const style = SIGNAL_STYLES[h.signalType];
            return (
              <div
                key={h.id}
                onClick={() => setActiveHotspotId(h.id)}
                className={`cursor-pointer rounded-lg border p-2.5 text-[12px] transition-colors ${
                  h.excluded
                    ? 'border-[#E5E7EB] bg-[#F9FAFB] opacity-55'
                    : h.pinned
                      ? 'border-indigo-300 bg-indigo-50/40'
                      : activeHotspotId === h.id
                        ? 'border-[#111827] bg-white'
                        : 'border-[#E5E7EB] bg-white hover:bg-[#FAFAFA]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="tabular-nums font-semibold text-[#111827]">
                    {fmtSec(h.startSec)}–{fmtSec(h.endSec)}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${style.badge}`}
                  >
                    {style.label}
                  </span>
                </div>
                {h.sampleComment && (
                  <p className="mt-1 line-clamp-2 text-[11.5px] text-[#4B5563]">
                    "{h.sampleComment}"
                  </p>
                )}
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 tabular-nums text-[11px] text-[#6B7280]">
                    <span className="inline-flex items-center gap-0.5">
                      <ThumbsUp className="h-3 w-3" />
                      {h.totalLikes}
                    </span>
                    <span>{h.commentCount} comments</span>
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleToggle(h, {
                          pinned: !h.pinned,
                          excluded: false,
                        });
                      }}
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${
                        h.pinned
                          ? 'bg-indigo-600 text-white'
                          : 'border border-[#E5E7EB] bg-white text-[#374151] hover:bg-[#F3F4F6]'
                      }`}
                    >
                      <Pin className="h-3 w-3" />
                      {h.pinned ? 'Pinned' : 'Pin'}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleToggle(h, {
                          excluded: !h.excluded,
                          pinned: false,
                        });
                      }}
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${
                        h.excluded
                          ? 'bg-red-600 text-white'
                          : 'border border-[#E5E7EB] bg-white text-[#374151] hover:bg-[#F3F4F6]'
                      }`}
                    >
                      <Ban className="h-3 w-3" />
                      {h.excluded ? 'Excluded' : 'Exclude'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
