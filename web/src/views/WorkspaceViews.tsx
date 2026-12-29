import { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  HardDrive,
  Link2,
  MessageSquare,
  PauseCircle,
  PlayCircle,
  Plus,
} from 'lucide-react';
import { ConnectionsPanel } from '../components/ConnectionsPanel';
import { Select } from '../components/Select';
import type {
  Bounty,
  Channel,
  ProvidersStatusResponse,
  Publication,
  WorkerJob,
} from '../data/types';

function fmtUsd(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

/* ── Analytics / Publications Table ──────────────────────────────────────── */
export function AnalyticsView({
  publications,
  bounties,
  channels,
  onPollStats,
  onSyncPayouts,
  onSynthesizeFromComments,
}: {
  publications: Publication[];
  bounties: Bounty[];
  channels: Channel[];
  onPollStats: () => Promise<string>;
  onSyncPayouts: () => Promise<string>;
  onSynthesizeFromComments: (pub: Publication) => void;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Analytics &amp; Publications
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Live Publications persisted in SQLite — YouTube Shorts views, 30-minute Content Rewards submission status, and estimated net earnings.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                setNotice(await onPollStats());
              } catch (err) {
                setNotice(err instanceof Error ? err.message : String(err));
              }
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-[12px] font-medium text-[#374151] hover:bg-[#F9FAFB]"
          >
            Poll YouTube Views
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                setNotice(await onSyncPayouts());
              } catch (err) {
                setNotice(err instanceof Error ? err.message : String(err));
              }
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#6366F1] px-3 text-[12px] font-semibold text-white hover:bg-indigo-600"
          >
            Sync Payouts
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-[13px] text-indigo-900">
          {notice}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        {publications.length === 0 ? (
          <div className="p-10 text-center text-[13px] text-[#6B7280]">
            No Publications in SQLite yet. Once you approve and upload a Clip Version, it will appear here with live view &amp; earnings tracking.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[12px] font-medium text-[#6B7280]">
                  <th className="px-4 py-3">Publication</th>
                  <th className="px-4 py-3">Channel</th>
                  <th className="px-4 py-3 text-right">Views</th>
                  <th className="px-4 py-3 text-right">Est. Net</th>
                  <th className="px-4 py-3 text-right">Settled</th>
                  <th className="px-4 py-3">CR Submission</th>
                  <th className="px-4 py-3 text-right">Viewer Feedback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6]">
                {publications.map((pub) => {
                  const ch = channels.find((c) => c.id === pub.channelId);
                  const bounty = bounties.find((b) => b.id === pub.bountyId);
                  return (
                    <tr key={pub.id} className="hover:bg-[#FAFAFA]">
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-[#111827]">
                          {pub.title}
                        </div>
                        <div className="text-[11.5px] text-[#6B7280]">
                          {bounty?.brand ?? pub.bountyId} ·{' '}
                          {pub.youtubeVideoId ?? 'MP4 Draft'} · {pub.publishedAt}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#374151]">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: ch?.color ?? '#6366F1' }}
                          />
                          {ch?.handle ?? pub.channelId}
                        </span>
                      </td>
                      <td className="tabular-nums px-4 py-3.5 text-right font-medium text-[#111827]">
                        {pub.views.toLocaleString()}
                      </td>
                      <td className="tabular-nums px-4 py-3.5 text-right font-semibold text-[#111827]">
                        {fmtUsd(pub.estNetEarningsCents)}
                      </td>
                      <td className="tabular-nums px-4 py-3.5 text-right text-emerald-700">
                        {fmtUsd(pub.settledPayoutCents)}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            pub.submissionStatus === 'approved'
                              ? 'bg-emerald-50 text-emerald-700'
                              : pub.submissionStatus === 'pending'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-gray-100 text-gray-700'
                          }`}
                        >
                          {pub.submissionStatus === 'approved' ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : (
                            <Clock className="h-3 w-3" />
                          )}
                          {pub.submissionStatus.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => onSynthesizeFromComments(pub)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#374151] hover:border-indigo-300 hover:text-indigo-700"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          Synthesize Revision
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Bounties View ───────────────────────────────────────────────────────── */
export function BountiesView({
  bounties,
  onConnectContentRewards,
  onSyncBounties,
  onCreateBounty,
  onToggleStatus,
  onAttachSource,
  onGenerateClips,
}: {
  bounties: Bounty[];
  onConnectContentRewards: () => Promise<void>;
  onSyncBounties: () => Promise<string>;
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
}) {
  const [name, setName] = useState('');
  const [cpmDollars, setCpmDollars] = useState('1.50');
  const [type, setType] = useState<'cpm' | 'per_post' | 'pool'>('cpm');
  const [prePostReview, setPrePostReview] = useState(false);
  const [isLegacy, setIsLegacy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [sourceUrls, setSourceUrls] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Bounties
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Sync joined Content Rewards campaigns via Creator MCP or add a manual legacy Bounty.
          </p>
        </div>
        <div className="flex items-center gap-2">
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
            {syncing ? 'Syncing...' : 'Sync Bounties'}
          </button>
        </div>
      </div>

      {/* Add real Bounty form */}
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

      {notice && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-[13px] text-indigo-900">
          {notice}
        </div>
      )}

      {bounties.length === 0 ? (
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-10 text-center text-[13px] text-[#6B7280]">
          No Bounties in SQLite yet. Add your first Content Rewards campaign above.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {bounties.map((b) => (
            <div
              key={b.id}
              className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#111827]">
                    {b.name}
                  </h2>
                  <p className="text-[12px] text-[#6B7280]">
                    {b.type.toUpperCase()} · {fmtUsd(b.cpmCents)}/1k ·{' '}
                    {b.prePostReview
                      ? 'Pre-post Review (MP4 Draft)'
                      : 'Post-publish MCP'}
                  </p>
                </div>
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
                <div className="font-medium text-[#111827]">
                  Rules ({b.rules.minSec}s–{b.rules.maxSec}s) ·{' '}
                  {b.sourceAssets.length} Source Asset(s)
                </div>
                {b.sourceAssets.map((a) => (
                  <div
                    key={a.id}
                    className="mt-1.5 flex items-center justify-between gap-2"
                  >
                    <span className="truncate font-mono text-[11px] text-[#6B7280]">
                      {a.url || a.title}
                    </span>
                    <button
                      type="button"
                      disabled={b.status !== 'active'}
                      onClick={async () => {
                        try {
                          setNotice(await onGenerateClips(b.id, a.id));
                        } catch (err) {
                          setNotice(err instanceof Error ? err.message : String(err));
                        }
                      }}
                      className="shrink-0 rounded-md bg-[#111827] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#1F2937] disabled:opacity-40"
                    >
                      Generate Clips (3×2)
                    </button>
                  </div>
                ))}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={sourceUrls[b.id] ?? ''}
                  onChange={(e) =>
                    setSourceUrls((prev) => ({ ...prev, [b.id]: e.target.value }))
                  }
                  placeholder="Source Asset URL (YouTube / VOD / Drive) or local file path (C:\Videos\...)"
                  className="h-8 flex-1 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 text-[12px] text-[#111827] placeholder-[#6B7280] focus:border-indigo-500 focus:bg-white"
                />
                <button
                  type="button"
                  disabled={!sourceUrls[b.id]?.trim()}
                  onClick={async () => {
                    const url = sourceUrls[b.id]?.trim();
                    if (!url) return;
                    const msg = await onAttachSource(b.id, url);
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
    </div>
  );
}

/* ── Channels View ───────────────────────────────────────────────────────── */
export function ChannelsView({
  channels,
  providersStatus,
  onConnectContentRewards,
  onDisconnectContentRewards,
  onSyncContentRewards,
  onConnectWhop,
  onSyncWhop,
  onDisconnectWhop,
  onConnectGoogleDrive,
  onConnectYouTube,
  onCreateChannel,
  onToggleLinked,
}: {
  channels: Channel[];
  providersStatus: ProvidersStatusResponse | null;
  onConnectContentRewards: () => Promise<void>;
  onDisconnectContentRewards: () => Promise<void>;
  onSyncContentRewards: () => Promise<string>;
  onConnectWhop: (apiKey: string, companyId?: string) => Promise<void>;
  onSyncWhop: () => Promise<string>;
  onDisconnectWhop: () => Promise<void>;
  onConnectGoogleDrive: () => Promise<void>;
  onConnectYouTube: () => Promise<void>;
  onCreateChannel: (input: {
    name: string;
    youtubeChannelId: string;
    linkedToContentRewards: boolean;
  }) => Promise<void>;
  onToggleLinked: (channelId: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [ytId, setYtId] = useState('');
  const [linked, setLinked] = useState(true);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !ytId.trim()) return;
    await onCreateChannel({
      name: name.trim(),
      youtubeChannelId: ytId.trim(),
      linkedToContentRewards: linked,
    });
    setName('');
    setYtId('');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Channels
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Connected YouTube Brand Channels persisted in SQLite (1 DPAPI-encrypted refresh token per Channel).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void onConnectYouTube()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#6366F1] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-indigo-600"
          >
            <Plus className="h-3.5 w-3.5" />
            Connect YouTube Channel (OAuth)
          </button>
          <a
            href="https://contentrewards.com/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12px] font-medium text-[#374151] hover:bg-[#F9FAFB]"
          >
            Manage Content Rewards links
            <ExternalLink className="h-3 w-3 text-[#9CA3AF]" />
          </a>
        </div>
      </div>

      <ConnectionsPanel
        status={providersStatus}
        onConnectContentRewards={onConnectContentRewards}
        onSyncContentRewards={onSyncContentRewards}
        onDisconnectContentRewards={onDisconnectContentRewards}
        onConnectWhop={onConnectWhop}
        onSyncWhop={onSyncWhop}
        onDisconnectWhop={onDisconnectWhop}
        onConnectGoogleDrive={onConnectGoogleDrive}
        onConnectYouTube={onConnectYouTube}
      />

      <form
        onSubmit={handleAdd}
        className="flex flex-wrap items-end gap-3 rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
      >
        <div className="min-w-[180px] flex-1">
          <label className="mb-1 block text-[11.5px] font-medium text-[#4B5563]">
            Channel Name
          </label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Daily Clips"
            className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-[13px]"
          />
        </div>
        <div className="min-w-[180px] flex-1">
          <label className="mb-1 block text-[11.5px] font-medium text-[#4B5563]">
            YouTube Channel ID / Handle
          </label>
          <input
            type="text"
            required
            value={ytId}
            onChange={(e) => setYtId(e.target.value)}
            placeholder="e.g. UC_xxxx or @MyChannel"
            className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-[13px]"
          />
        </div>
        <label className="flex h-9 items-center gap-1.5 text-[12px] text-[#4B5563]">
          <input
            type="checkbox"
            checked={linked}
            onChange={(e) => setLinked(e.target.checked)}
            className="accent-indigo-600"
          />
          Linked in Content Rewards
        </label>
        <button
          type="submit"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#111827] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#1F2937]"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Channel
        </button>
      </form>

      {channels.length === 0 ? (
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-10 text-center text-[13px] text-[#6B7280]">
          No Channels registered in SQLite yet. Add your YouTube Brand Channel above.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {channels.map((ch) => (
            <div
              key={ch.id}
              className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
            >
              <div className="flex items-center gap-2.5">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-[12px] font-bold text-white"
                  style={{ backgroundColor: ch.color }}
                >
                  {ch.name.slice(0, 2).toUpperCase()}
                </span>
                <div>
                  <div className="text-[14px] font-semibold text-[#111827]">
                    {ch.name}
                  </div>
                  <div className="text-[12px] text-[#6B7280]">{ch.handle}</div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[#F3F4F6] pt-3 text-[12px]">
                <span className="text-[#4B5563]">Content Rewards link</span>
                <button
                  type="button"
                  onClick={() => void onToggleLinked(ch.id)}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    ch.linkedToContentRewards
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  <Link2 className="h-3 w-3" />
                  {ch.linkedToContentRewards ? 'Linked' : 'Not linked'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Worker Job Queue View ───────────────────────────────────────────────── */
export function JobsView({
  jobs,
  freeDiskBytes,
  diskPaused,
}: {
  jobs: WorkerJob[];
  freeDiskBytes: number;
  diskPaused: boolean;
}) {
  const freeGb = (freeDiskBytes / (1024 * 1024 * 1024)).toFixed(1);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Job Queue &amp; Local Resources
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Live SQLite WAL durable lanes: 1 NVENC render, 1 WebGPU transcribe, 1 upload/Channel, priority Content Rewards submissions.
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium ${
            diskPaused
              ? 'border-red-200 bg-red-50 text-red-700'
              : 'border-[#E5E7EB] bg-white text-[#374151]'
          }`}
        >
          <HardDrive
            className={`h-3.5 w-3.5 ${diskPaused ? 'text-red-600' : 'text-emerald-600'}`}
          />
          {diskPaused
            ? `Disk guard PAUSED · ${freeGb} GB free (< 5 GB)`
            : `Disk guard OK · ${freeGb} GB free`}
        </span>
      </div>

      <div className="rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        {jobs.length === 0 ? (
          <div className="p-10 text-center text-[13px] text-[#6B7280]">
            No background jobs queued or running in SQLite.
          </div>
        ) : (
          <div className="divide-y divide-[#F3F4F6]">
            {jobs.map((job) => (
              <div
                key={job.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-[#F3F4F6] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#374151]">
                      {job.lane}
                    </span>
                    <span className="text-[13px] font-semibold text-[#111827]">
                      {job.label}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[12px] text-[#6B7280]">
                    {job.detail}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-[11.5px] text-[#6B7280]">
                    {job.updatedAt}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      job.status === 'done'
                        ? 'bg-emerald-50 text-emerald-700'
                        : job.status === 'running'
                          ? 'bg-indigo-50 text-indigo-700'
                          : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {job.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
