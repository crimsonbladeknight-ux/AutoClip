import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Compass,
  ExternalLink,
  Flame,
  Link2,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { ConnectionsPanel } from '../components/ConnectionsPanel';
import { Select } from '../components/Select';
import { apiExploreBounties } from '../data/api';
import type {
  Bounty,
  Clip,
  ExploreBountiesResponse,
  ProvidersStatusResponse,
  Publication,
} from '../data/types';

function fmtUsd(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

export interface BountiesViewProps {
  bounties: Bounty[];
  clips: Clip[];
  publications: Publication[];
  providersStatus: ProvidersStatusResponse | null;
  onConnectContentRewards: () => Promise<void>;
  onDisconnectContentRewards: () => Promise<void>;
  onSyncBounties: () => Promise<string>;
  onConnectWhop: (apiKey: string, companyId?: string) => Promise<void>;
  onSyncWhop: () => Promise<string>;
  onDisconnectWhop: () => Promise<void>;
  onConnectGoogleDrive: () => Promise<void>;
  onConnectYouTube: () => Promise<void>;
  onCreateBounty: (input: {
    name: string;
    cpmCents: number;
    type: 'cpm' | 'per_post' | 'pool';
    prePostReview: boolean;
    isLegacy?: boolean;
  }) => Promise<void>;
  onToggleStatus: (bountyId: string) => Promise<void>;
  onAttachSource: (bountyId: string, sourceInput: string) => Promise<string>;
  onGenerateClips: (bountyId: string, sourceAssetId: string) => Promise<string>;
  onPlanClipsInStudio: (bountyId: string, sourceAssetId: string) => void;
}

export function BountiesView({
  bounties,
  clips,
  publications,
  providersStatus,
  onConnectContentRewards,
  onDisconnectContentRewards,
  onSyncBounties,
  onConnectWhop,
  onSyncWhop,
  onDisconnectWhop,
  onConnectGoogleDrive,
  onConnectYouTube,
  onCreateBounty,
  onToggleStatus,
  onAttachSource,
  onGenerateClips,
  onPlanClipsInStudio,
}: BountiesViewProps) {
  const [subTab, setSubTab] = useState<'joined' | 'explore'>('joined');
  const [selectedBountyId, setSelectedBountyId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [cpmDollars, setCpmDollars] = useState('1.50');
  const [type, setType] = useState<'cpm' | 'per_post' | 'pool'>('cpm');
  const [prePostReview, setPrePostReview] = useState(false);
  const [isLegacy, setIsLegacy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [sourceUrls, setSourceUrls] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  // Explore Latest state
  const [exploreQuery, setExploreQuery] = useState('');
  const [exploreLoading, setExploreLoading] = useState(false);
  const [exploreData, setExploreData] = useState<ExploreBountiesResponse | null>(
    null,
  );
  const [exploreError, setExploreError] = useState<string | null>(null);

  const loadExplore = async (q = exploreQuery) => {
    setExploreLoading(true);
    setExploreError(null);
    try {
      const res = await apiExploreBounties(q, 'youtube');
      setExploreData(res);
    } catch (err) {
      setExploreError(err instanceof Error ? err.message : String(err));
    } finally {
      setExploreLoading(false);
    }
  };

  useEffect(() => {
    if (subTab === 'explore' && !exploreData && !exploreLoading) {
      void loadExplore('');
    }
  }, [subTab]);

  const handleAddBounty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onCreateBounty({
      name: name.trim(),
      cpmCents: Math.round(Number(cpmDollars || 0) * 100),
      type,
      prePostReview,
      isLegacy,
    });
    setNotice(`Saved "${name.trim()}" to SQLite.`);
    setName('');
  };

  const selectedBounty = selectedBountyId
    ? bounties.find((b) => b.id === selectedBountyId) ?? null
    : null;

  // Bounty Detail view
  if (selectedBounty) {
    const bountyPubs = publications.filter(
      (p) => p.bountyId === selectedBounty.id,
    );
    const bountyClips = clips.filter((c) => c.bountyId === selectedBounty.id);
    const pendingVersions = bountyClips.flatMap((c) =>
      c.versions
        .filter((v) => v.status === 'pending_approval')
        .map((v) => ({ clip: c, version: v })),
    );

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSelectedBountyId(null)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#374151] hover:bg-[#F9FAFB]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Bounties
            </button>
            <div>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[#111827]">
                {selectedBounty.name}
              </h1>
              <p className="text-[12px] text-[#6B7280]">
                {selectedBounty.type.toUpperCase()} ·{' '}
                {fmtUsd(selectedBounty.cpmCents)}/1k · Rules:{' '}
                {selectedBounty.rules.minSec}s–{selectedBounty.rules.maxSec}s
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onToggleStatus(selectedBounty.id)}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-semibold ${
              selectedBounty.status === 'active'
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-amber-50 text-amber-800'
            }`}
          >
            {selectedBounty.status === 'active' ? (
              <PauseCircle className="h-3.5 w-3.5" />
            ) : (
              <PlayCircle className="h-3.5 w-3.5" />
            )}
            {selectedBounty.status}
          </button>
        </div>

        {notice && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-[13px] text-indigo-900">
            {notice}
          </div>
        )}

        {/* Source Assets & Plan Clips */}
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-[#111827]">
              Source Assets ({selectedBounty.sourceAssets.length})
            </h2>
          </div>

          <div className="space-y-2">
            {selectedBounty.sourceAssets.length === 0 ? (
              <p className="text-[12.5px] text-[#6B7280]">
                No Source Assets attached yet. Paste a YouTube/VOD URL or local video path below.
              </p>
            ) : (
              selectedBounty.sourceAssets.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[12px] text-[#111827]">
                      {a.url || a.title}
                    </div>
                    <div className="text-[11px] text-[#6B7280]">
                      Asset ID: {a.id}
                      {a.durationSec > 0 ? ` · ${Math.round(a.durationSec)}s` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onPlanClipsInStudio(selectedBounty.id, a.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#6366F1] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-indigo-600"
                    >
                      <Flame className="h-3.5 w-3.5" />
                      Plan Clips
                    </button>
                    <button
                      type="button"
                      disabled={selectedBounty.status !== 'active'}
                      onClick={async () => {
                        try {
                          setNotice(await onGenerateClips(selectedBounty.id, a.id));
                        } catch (err) {
                          setNotice(err instanceof Error ? err.message : String(err));
                        }
                      }}
                      className="rounded-lg bg-[#111827] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#1F2937] disabled:opacity-40"
                    >
                      Generate Clips (3×2)
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={sourceUrls[selectedBounty.id] ?? ''}
              onChange={(e) =>
                setSourceUrls((prev) => ({
                  ...prev,
                  [selectedBounty.id]: e.target.value,
                }))
              }
              placeholder="Attach Source Asset URL (YouTube / VOD / Drive) or local file path..."
              className="h-9 flex-1 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-[12.5px]"
            />
            <button
              type="button"
              disabled={!sourceUrls[selectedBounty.id]?.trim()}
              onClick={async () => {
                const val = sourceUrls[selectedBounty.id]?.trim();
                if (!val) return;
                setNotice(await onAttachSource(selectedBounty.id, val));
                setSourceUrls((prev) => ({ ...prev, [selectedBounty.id]: '' }));
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-[12px] font-semibold text-[#111827] hover:bg-[#F9FAFB] disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              Attach Source
            </button>
          </div>
        </div>

        {/* Pending Clip Versions */}
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <h2 className="mb-3 text-[15px] font-semibold text-[#111827]">
            Pending Clip Versions ({pendingVersions.length})
          </h2>
          {pendingVersions.length === 0 ? (
            <p className="text-[12.5px] text-[#6B7280]">
              No Clip Versions awaiting approval for this Bounty.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {pendingVersions.map(({ clip, version }) => (
                <div
                  key={version.id}
                  className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3"
                >
                  <div className="flex items-center justify-between text-[12px] font-semibold text-[#111827]">
                    <span className="truncate">{clip.title}</span>
                    <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10.5px] text-indigo-700">
                      v{version.versionNumber}
                    </span>
                  </div>
                  <div className="mt-1 text-[11.5px] text-[#6B7280]">
                    {version.recipe.preset} · {version.changeSummary}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bounty Publications performance table */}
        <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="border-b border-[#F3F4F6] px-5 py-3.5">
            <h2 className="text-[15px] font-semibold text-[#111827]">
              Publications ({bountyPubs.length})
            </h2>
          </div>
          {bountyPubs.length === 0 ? (
            <div className="p-6 text-[12.5px] text-[#6B7280]">
              No Publications uploaded for this Bounty yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[12px] font-medium text-[#6B7280]">
                    <th className="px-4 py-2.5">Video</th>
                    <th className="px-4 py-2.5 text-right">Views</th>
                    <th className="px-4 py-2.5 text-right">Est. Net</th>
                    <th className="px-4 py-2.5">Submission</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F6]">
                  {bountyPubs.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5 font-medium text-[#111827]">
                        {p.title}
                      </td>
                      <td className="tabular-nums px-4 py-2.5 text-right">
                        {p.views.toLocaleString()}
                      </td>
                      <td className="tabular-nums px-4 py-2.5 text-right font-semibold">
                        {fmtUsd(p.estNetEarningsCents)}
                      </td>
                      <td className="px-4 py-2.5 text-[12px] text-[#4B5563]">
                        {p.submissionStatus.replace('_', ' ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Bounties
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Manage joined Content Rewards campaigns or explore the latest public YouTube bounties.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                await onConnectContentRewards();
                setNotice('Opened Content Rewards OAuth sign-in in a new tab.');
              } catch (err) {
                setNotice(err instanceof Error ? err.message : String(err));
              }
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-[12px] font-medium text-[#374151] hover:bg-[#F9FAFB]"
          >
            <Link2 className="h-3.5 w-3.5" />
            Connect Content Rewards
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={async () => {
              setSyncing(true);
              try {
                const msg = await onSyncBounties();
                setNotice(msg);
              } catch (err) {
                setNotice(err instanceof Error ? err.message : String(err));
              } finally {
                setSyncing(false);
              }
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#6366F1] px-3 text-[12px] font-semibold text-white hover:bg-indigo-600 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing...' : 'Sync Joined Bounties'}
          </button>
        </div>
      </div>

      <ConnectionsPanel
        status={providersStatus}
        onConnectContentRewards={onConnectContentRewards}
        onSyncContentRewards={onSyncBounties}
        onDisconnectContentRewards={onDisconnectContentRewards}
        onConnectWhop={onConnectWhop}
        onSyncWhop={onSyncWhop}
        onDisconnectWhop={onDisconnectWhop}
        onConnectGoogleDrive={onConnectGoogleDrive}
        onConnectYouTube={onConnectYouTube}
      />

      {/* Sub-tabs: Joined vs Explore Latest */}
      <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-white p-1">
        <button
          type="button"
          onClick={() => setSubTab('joined')}
          className={`rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
            subTab === 'joined'
              ? 'bg-[#111827] text-white'
              : 'text-[#4B5563] hover:text-[#111827]'
          }`}
        >
          Joined ({bounties.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('explore')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
            subTab === 'explore'
              ? 'bg-[#111827] text-white'
              : 'text-[#4B5563] hover:text-[#111827]'
          }`}
        >
          <Compass className="h-3.5 w-3.5" />
          Explore Latest
        </button>
      </div>

      {notice && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-[13px] text-indigo-900">
          {notice}
        </div>
      )}

      {subTab === 'explore' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                type="text"
                value={exploreQuery}
                onChange={(e) => setExploreQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadExplore(exploreQuery);
                }}
                placeholder="Search latest YouTube bounties..."
                className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white pl-9 pr-3 text-[13px]"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadExplore(exploreQuery)}
              disabled={exploreLoading}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-[12.5px] font-medium text-[#111827] hover:bg-[#F9FAFB]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${exploreLoading ? 'animate-spin' : ''}`}
              />
              Refresh Feed
            </button>
          </div>

          {exploreError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
              {exploreError}
            </div>
          )}

          {exploreData?.fallbackOnly && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white p-5">
              <div>
                <div className="text-[14px] font-semibold text-[#111827]">
                  Browse live campaigns directly on Content Rewards
                </div>
                <p className="mt-0.5 text-[12.5px] text-[#6B7280]">
                  Join campaigns in your browser, then click <strong>Sync Joined Bounties</strong> above to pull them into AutoClip.
                </p>
              </div>
              <a
                href={exploreData.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#6366F1] px-3.5 py-2 text-[12.5px] font-semibold text-white hover:bg-indigo-600"
              >
                Open Content Rewards Discover
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          )}

          {exploreData && exploreData.items.length > 0 && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {exploreData.items.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-[15px] font-semibold text-[#111827]">
                        {item.title}
                      </h3>
                      <span className="tabular-nums shrink-0 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-emerald-700">
                        {fmtUsd(item.cpmCents)}/1k
                      </span>
                    </div>
                    <p className="mt-1.5 text-[12.5px] text-[#6B7280]">
                      {item.summary}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-[#4B5563]">
                      {item.platforms.map((p) => (
                        <span
                          key={p}
                          className="rounded bg-[#F3F4F6] px-2 py-0.5 font-medium"
                        >
                          {p}
                        </span>
                      ))}
                      {item.remainingBudgetCents != null && (
                        <span className="tabular-nums rounded bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                          Remaining: {fmtUsd(item.remainingBudgetCents)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-end border-t border-[#F3F4F6] pt-3">
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#111827] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#1F2937]"
                    >
                      Open &amp; Join on Content Rewards
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Add manual / legacy Bounty form */}
          <form
            onSubmit={handleAddBounty}
            className="flex flex-wrap items-end gap-3 rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
          >
            <div className="min-w-[220px] flex-1">
              <label className="mb-1 block text-[11.5px] font-medium text-[#4B5563]">
                Bounty Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Founders Podcast — $1.80 CPM"
                className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-[13px] text-[#111827] focus:border-indigo-500 focus:bg-white"
              />
            </div>
            <div className="w-28">
              <label className="mb-1 block text-[11.5px] font-medium text-[#4B5563]">
                CPM ($)
              </label>
              <input
                type="number"
                step="0.05"
                min="0"
                value={cpmDollars}
                onChange={(e) => setCpmDollars(e.target.value)}
                className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 text-[13px] text-[#111827]"
              />
            </div>
            <div className="w-32">
              <label className="mb-1 block text-[11.5px] font-medium text-[#4B5563]">
                Type
              </label>
              <Select
                value={type}
                onChange={(val) => setType(val as 'cpm' | 'per_post' | 'pool')}
                ariaLabel="Bounty payout type"
                size="md"
                className="w-full"
                menuMinWidth={140}
                options={[
                  { value: 'cpm', label: 'CPM' },
                  { value: 'per_post', label: 'Per Post' },
                  { value: 'pool', label: 'Pool' },
                ]}
              />
            </div>
            <label className="flex h-9 items-center gap-1.5 text-[12px] text-[#4B5563]">
              <input
                type="checkbox"
                checked={prePostReview}
                onChange={(e) => setPrePostReview(e.target.checked)}
                className="accent-indigo-600"
              />
              Pre-post Draft
            </label>
            <label className="flex h-9 items-center gap-1.5 text-[12px] text-[#4B5563]">
              <input
                type="checkbox"
                checked={isLegacy}
                onChange={(e) => setIsLegacy(e.target.checked)}
                className="accent-indigo-600"
              />
              Legacy Whop
            </label>
            <button
              type="submit"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#111827] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#1F2937]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Bounty
            </button>
          </form>

          {bounties.length === 0 ? (
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-10 text-center text-[13px] text-[#6B7280]">
              No joined Bounties in SQLite yet. Switch to <strong>Explore Latest</strong>, sync joined Bounties, or add one manually above.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {bounties.map((b) => (
                <div
                  key={b.id}
                  className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedBountyId(b.id)}
                      className="text-left hover:underline"
                    >
                      <h2 className="text-[15px] font-semibold text-[#111827]">
                        {b.name}
                      </h2>
                      <p className="text-[12px] text-[#6B7280]">
                        {b.type.toUpperCase()} · {fmtUsd(b.cpmCents)}/1k ·{' '}
                        {b.prePostReview
                          ? 'Pre-post Review (MP4 Draft)'
                          : 'Post-publish MCP'}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onToggleStatus(b.id)}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
                        b.status === 'active'
                          ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      {b.status === 'active' ? (
                        <PauseCircle className="h-3.5 w-3.5" />
                      ) : (
                        <PlayCircle className="h-3.5 w-3.5" />
                      )}
                      {b.status}
                    </button>
                  </div>

                  <div className="mt-3 rounded-lg bg-[#F9FAFB] p-3 text-[12px] text-[#4B5563]">
                    <div className="flex items-center justify-between font-medium text-[#111827]">
                      <span>
                        Rules ({b.rules.minSec}s–{b.rules.maxSec}s) ·{' '}
                        {b.sourceAssets.length} Source Asset(s)
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedBountyId(b.id)}
                        className="text-[11.5px] font-semibold text-indigo-600 hover:underline"
                      >
                        Open Details →
                      </button>
                    </div>
                    {b.sourceAssets.map((a) => (
                      <div
                        key={a.id}
                        className="mt-1.5 flex items-center justify-between gap-2"
                      >
                        <span className="truncate font-mono text-[11px] text-[#6B7280]">
                          {a.url || a.title}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onPlanClipsInStudio(b.id, a.id)}
                            className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            Plan Clips
                          </button>
                          <button
                            type="button"
                            disabled={b.status !== 'active'}
                            onClick={async () => {
                              try {
                                setNotice(await onGenerateClips(b.id, a.id));
                              } catch (err) {
                                setNotice(
                                  err instanceof Error ? err.message : String(err),
                                );
                              }
                            }}
                            className="rounded-md bg-[#111827] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#1F2937] disabled:opacity-40"
                          >
                            Generate 3×2
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={sourceUrls[b.id] ?? ''}
                      onChange={(e) =>
                        setSourceUrls((prev) => ({
                          ...prev,
                          [b.id]: e.target.value,
                        }))
                      }
                      placeholder="Source Asset URL or local file path (C:\Videos\...)"
                      className="h-8 flex-1 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 text-[12px] text-[#111827] placeholder-[#6B7280] focus:border-indigo-500 focus:bg-white"
                    />
                    <button
                      type="button"
                      disabled={!sourceUrls[b.id]?.trim()}
                      onClick={async () => {
                        const val = sourceUrls[b.id]?.trim();
                        if (!val) return;
                        const msg = await onAttachSource(b.id, val);
                        setNotice(msg);
                        setSourceUrls((prev) => ({ ...prev, [b.id]: '' }));
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#6366F1] px-3 text-[12px] font-semibold text-white hover:bg-indigo-600 disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Attach Source
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
