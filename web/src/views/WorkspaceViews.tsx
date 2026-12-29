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
  Sparkles,
} from 'lucide-react';
import type {
  Bounty,
  Channel,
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
  onSynthesizeFromComments,
}: {
  publications: Publication[];
  bounties: Bounty[];
  channels: Channel[];
  onSynthesizeFromComments: (pub: Publication) => void;
}) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
          Analytics &amp; Publications
        </h1>
        <p className="mt-0.5 text-[13px] text-[#6B7280]">
          Track YouTube Shorts views, 30-minute Content Rewards submission status, estimated net earnings (10% fee applied), and viewer-comment revisions.
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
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
                        {bounty?.brand} · {pub.youtubeVideoId ?? 'MP4 Draft'} ·{' '}
                        {pub.publishedAt}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#374151]">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: ch?.color ?? '#6366F1' }}
                        />
                        {ch?.handle}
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
                              : 'bg-red-50 text-red-700'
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
                      {pub.topViewerComment ? (
                        <button
                          type="button"
                          onClick={() => onSynthesizeFromComments(pub)}
                          title={pub.topViewerComment}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#374151] hover:border-indigo-300 hover:text-indigo-700"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          Synthesize Revision
                        </button>
                      ) : (
                        <span className="text-[11.5px] text-[#9CA3AF]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ── Bounties View ───────────────────────────────────────────────────────── */
export function BountiesView({
  bounties,
  onToggleStatus,
  onGenerateClip,
}: {
  bounties: Bounty[];
  onToggleStatus: (bountyId: string) => void;
  onGenerateClip: (bountyId: string, sourceUrl: string) => string;
}) {
  const [sourceUrl, setSourceUrl] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
          Bounties
        </h1>
        <p className="mt-0.5 text-[13px] text-[#6B7280]">
          Joined Whop Content Rewards campaigns synced via Creator MCP (`list_my_campaigns`). Pausing a Bounty immediately halts generation and uploads.
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-[13px] text-indigo-900">
          {notice}
        </div>
      )}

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
                  {b.brand} · {b.type.toUpperCase()} ·{' '}
                  {b.prePostReview ? 'Pre-post Review (MP4 Draft)' : 'Post-publish MCP'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onToggleStatus(b.id)}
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
                Rules ({b.rules.minSec}s–{b.rules.maxSec}s ·{' '}
                {b.rules.requiredHashtags.join(' ')})
              </div>
              <div className="mt-0.5">{b.rules.notes}</div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                type="url"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="Paste Source Asset URL (YouTube / VOD / Drive)..."
                className="h-8 flex-1 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 text-[12px] text-[#111827] placeholder-[#6B7280] focus:border-indigo-500 focus:bg-white"
              />
              <button
                type="button"
                disabled={b.status !== 'active'}
                onClick={() => {
                  const msg = onGenerateClip(
                    b.id,
                    sourceUrl || b.sourceAssets[0]?.url || '',
                  );
                  setNotice(msg);
                  setSourceUrl('');
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#6366F1] px-3 text-[12px] font-semibold text-white hover:bg-indigo-600 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Generate Clip (2v)
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── Channels View ───────────────────────────────────────────────────────── */
export function ChannelsView({
  channels,
  onToggleLinked,
}: {
  channels: Channel[];
  onToggleLinked: (channelId: string) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Channels
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Connected YouTube Brand Channels under your Google Account (1 DPAPI-encrypted refresh token per Channel).
          </p>
        </div>
        <a
          href="https://contentrewards.com/"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12px] font-medium text-[#374151] hover:bg-[#F9FAFB]"
        >
          <Plus className="h-3.5 w-3.5" />
          Manage Content Rewards links
          <ExternalLink className="h-3 w-3 text-[#9CA3AF]" />
        </a>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {channels.map((ch) => (
          <div
            key={ch.id}
            className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
          >
            <div className="flex items-start justify-between gap-2">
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
                  <div className="text-[12px] text-[#6B7280]">
                    {ch.handle} · {ch.subscribers.toLocaleString()} subs
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-[#F3F4F6] pt-3 text-[12px]">
              <span className="text-[#4B5563]">Content Rewards link</span>
              <button
                type="button"
                onClick={() => onToggleLinked(ch.id)}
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

            <div className="mt-2.5">
              <div className="mb-1 flex justify-between text-[11.5px] text-[#6B7280]">
                <span>Daily YouTube uploads</span>
                <span className="tabular-nums font-medium text-[#111827]">
                  {ch.uploadsToday} / {ch.dailyQuotaLimit}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#F3F4F6]">
                <div
                  className="h-full rounded-full bg-[#6366F1]"
                  style={{
                    width: `${Math.min(100, (ch.uploadsToday / ch.dailyQuotaLimit) * 100)}%`,
                  }}
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── Worker Job Queue View ───────────────────────────────────────────────── */
export function JobsView({ jobs }: { jobs: WorkerJob[] }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Job Queue &amp; Local Resources
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            SQLite WAL durable lanes: 1 NVENC render, 1 WebGPU transcribe, 1 upload/Channel, priority Content Rewards submissions.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-white px-3 py-1 text-[12px] font-medium text-[#374151]">
          <HardDrive className="h-3.5 w-3.5 text-emerald-600" />
          Disk guard OK · 142 GB free (&gt; 5 GB floor)
        </span>
      </div>

      <div className="rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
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
      </div>
    </div>
  );
}
