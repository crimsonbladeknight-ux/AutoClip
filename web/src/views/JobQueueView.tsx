import { useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  Film,
  HardDrive,
  Loader2,
  Mic,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { WorkerJob } from '../data/types';

export interface JobQueueViewProps {
  jobs: WorkerJob[];
  freeDiskBytes: number;
  diskPaused: boolean;
  quota: Record<string, number>;
  onRunCleanup: () => Promise<{ deletedCount: number; freedBytes: number }>;
}

interface StageMeta {
  title: string;
  shortTitle: string;
  description: string;
  icon: typeof Download;
  accentBg: string;
  accentText: string;
}

const STAGE_META: Record<string, StageMeta> = {
  download: {
    title: 'Audio Download',
    shortTitle: '1. Download',
    description: 'Pulling source audio via local .venv yt-dlp',
    icon: Download,
    accentBg: 'bg-sky-50',
    accentText: 'text-sky-600',
  },
  transcribe: {
    title: 'Local Transcription',
    shortTitle: '2. Transcribe',
    description: 'Generating word-level timestamps via faster-whisper',
    icon: Mic,
    accentBg: 'bg-violet-50',
    accentText: 'text-violet-600',
  },
  llm_select: {
    title: 'AI Clip Selection',
    shortTitle: '3. AI Select',
    description: 'Picking non-duplicate viral moments & 3×2 recipes',
    icon: Sparkles,
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-600',
  },
  render: {
    title: '9:16 Video Render',
    shortTitle: '4. Render',
    description: 'Cutting vertical Short with hook overlay & uploading to Drive',
    icon: Film,
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-600',
  },
  upload: {
    title: 'YouTube Upload',
    shortTitle: '5. Upload',
    description: 'Publishing approved Short to your YouTube channel',
    icon: Upload,
    accentBg: 'bg-rose-50',
    accentText: 'text-rose-600',
  },
  submit_cr: {
    title: 'Content Rewards Submit',
    shortTitle: '6. Submit CR',
    description: 'Submitting live YouTube URL within the 30-min window',
    icon: Send,
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-600',
  },
  poll_stats: {
    title: 'YouTube Stats Sync',
    shortTitle: 'Stats Sync',
    description: 'Polling views and earnings for published Shorts',
    icon: BarChart3,
    accentBg: 'bg-slate-100',
    accentText: 'text-slate-600',
  },
  sync_cr: {
    title: 'Content Rewards Sync',
    shortTitle: 'CR Sync',
    description: 'Syncing campaigns, submissions, and settled payouts',
    icon: RefreshCw,
    accentBg: 'bg-slate-100',
    accentText: 'text-slate-600',
  },
  stats: {
    title: 'Analytics Sync',
    shortTitle: 'Stats',
    description: 'Refreshing performance metrics',
    icon: BarChart3,
    accentBg: 'bg-slate-100',
    accentText: 'text-slate-600',
  },
};

const PIPELINE_ORDER = [
  'download',
  'transcribe',
  'llm_select',
  'render',
  'upload',
  'submit_cr',
] as const;

function formatRelativeTime(iso: string): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function shortJobId(id: string): string {
  if (id.length <= 24) return id;
  return `${id.slice(0, 14)}…${id.slice(-6)}`;
}

type StatusTab = 'all' | 'active' | 'attention' | 'done';

export function JobQueueView({
  jobs,
  freeDiskBytes,
  diskPaused,
  quota,
  onRunCleanup,
}: JobQueueViewProps) {
  const [tab, setTab] = useState<StatusTab>('all');
  const [cleaning, setCleaning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const freeGb = (freeDiskBytes / (1024 * 1024 * 1024)).toFixed(1);
  const uploadsUsed = quota.yt_videos_insert ?? 0;
  const statsUsed = quota.yt_batch_stats ?? 0;
  const commentsUsed = quota.yt_comment_sync ?? 0;

  const counts = useMemo(() => {
    let running = 0;
    let queued = 0;
    let attention = 0;
    let done = 0;
    for (const j of jobs) {
      if (j.status === 'running') running++;
      else if (j.status === 'queued') queued++;
      else if (j.status === 'failed' || j.status === 'retrying') attention++;
      else if (j.status === 'done') done++;
    }
    return { running, queued, attention, done };
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    if (tab === 'active') {
      return jobs.filter((j) => j.status === 'running' || j.status === 'queued');
    }
    if (tab === 'attention') {
      return jobs.filter((j) => j.status === 'failed' || j.status === 'retrying');
    }
    if (tab === 'done') {
      return jobs.filter((j) => j.status === 'done');
    }
    return jobs;
  }, [jobs, tab]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Job Queue
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Track every background step from video download to YouTube upload and Content Rewards submission.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
              ? `Storage low · ${freeGb} GB free`
              : `${freeGb} GB free`}
          </span>

          <button
            type="button"
            disabled={cleaning}
            onClick={async () => {
              setCleaning(true);
              try {
                const res = await onRunCleanup();
                const mb = (res.freedBytes / (1024 * 1024)).toFixed(2);
                setNotice(
                  `Cleanup removed ${res.deletedCount} expired file(s), freeing ${mb} MB.`,
                );
              } catch (err) {
                setNotice(err instanceof Error ? err.message : String(err));
              } finally {
                setCleaning(false);
              }
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-[12px] font-medium text-[#374151] hover:bg-[#F9FAFB] disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {cleaning ? 'Cleaning...' : 'Clean Up Disk'}
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-[13px] text-indigo-900">
          {notice}
        </div>
      )}

      {/* 4 Summary Status Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => setTab('active')}
          className="rounded-xl border border-[#E5E7EB] bg-white p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-[#D1D5DB]"
        >
          <div className="flex items-center justify-between text-[12px] font-medium text-[#6B7280]">
            <span>Running now</span>
            <span
              className={`h-2 w-2 rounded-full ${
                counts.running > 0 ? 'animate-pulse bg-indigo-500' : 'bg-[#D1D5DB]'
              }`}
            />
          </div>
          <div className="tabular-nums mt-2 text-[24px] font-semibold text-[#111827]">
            {counts.running}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('active')}
          className="rounded-xl border border-[#E5E7EB] bg-white p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-[#D1D5DB]"
        >
          <div className="flex items-center justify-between text-[12px] font-medium text-[#6B7280]">
            <span>Waiting in queue</span>
            <Clock className="h-3.5 w-3.5 text-[#9CA3AF]" />
          </div>
          <div className="tabular-nums mt-2 text-[24px] font-semibold text-[#111827]">
            {counts.queued}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('attention')}
          className={`rounded-xl border p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors ${
            counts.attention > 0
              ? 'border-red-200 bg-red-50/40 hover:border-red-300'
              : 'border-[#E5E7EB] bg-white hover:border-[#D1D5DB]'
          }`}
        >
          <div className="flex items-center justify-between text-[12px] font-medium text-[#6B7280]">
            <span>Failed / Retrying</span>
            <AlertCircle
              className={`h-3.5 w-3.5 ${
                counts.attention > 0 ? 'text-red-500' : 'text-[#9CA3AF]'
              }`}
            />
          </div>
          <div
            className={`tabular-nums mt-2 text-[24px] font-semibold ${
              counts.attention > 0 ? 'text-red-700' : 'text-[#111827]'
            }`}
          >
            {counts.attention}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('done')}
          className="rounded-xl border border-[#E5E7EB] bg-white p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-[#D1D5DB]"
        >
          <div className="flex items-center justify-between text-[12px] font-medium text-[#6B7280]">
            <span>Completed</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          </div>
          <div className="tabular-nums mt-2 text-[24px] font-semibold text-[#111827]">
            {counts.done}
          </div>
        </button>
      </div>

      {/* Visual 6-Stage Pipeline Overview */}
      <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-[#111827]">
            Clip Automation Pipeline
          </h2>
          <span className="text-[11.5px] text-[#6B7280]">
            Jobs flow left to right automatically
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
          {PIPELINE_ORDER.map((laneKey) => {
            const meta = STAGE_META[laneKey];
            const Icon = meta.icon;
            const laneJobs = jobs.filter((j) => j.lane === laneKey);
            const running = laneJobs.filter((j) => j.status === 'running').length;
            const queued = laneJobs.filter((j) => j.status === 'queued').length;
            const failed = laneJobs.filter(
              (j) => j.status === 'failed' || j.status === 'retrying',
            ).length;
            const done = laneJobs.filter((j) => j.status === 'done').length;

            const isActive = running > 0 || queued > 0;
            return (
              <div
                key={laneKey}
                className={`rounded-xl border p-3 transition-colors ${
                  running > 0
                    ? 'border-indigo-300 bg-indigo-50/40'
                    : failed > 0
                      ? 'border-red-200 bg-red-50/30'
                      : 'border-[#E5E7EB] bg-[#FAFAFB]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-lg ${meta.accentBg} ${meta.accentText}`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  {running > 0 ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700">
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      {running} active
                    </span>
                  ) : failed > 0 ? (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10.5px] font-semibold text-red-700">
                      {failed} issue
                    </span>
                  ) : queued > 0 ? (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800">
                      {queued} queued
                    </span>
                  ) : (
                    <span className="text-[10.5px] font-medium text-[#9CA3AF]">
                      {done > 0 ? `${done} done` : 'Idle'}
                    </span>
                  )}
                </div>
                <div className="mt-2.5 text-[12.5px] font-semibold text-[#111827]">
                  {meta.shortTitle}
                </div>
                <div className="mt-0.5 text-[11px] leading-snug text-[#6B7280]">
                  {isActive
                    ? `${running} running · ${queued} queued`
                    : `${done} completed`}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Activity Feed with Filter Tabs */}
      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F3F4F6] px-4 py-3">
          <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-0.5">
            {(
              [
                { id: 'all', label: `All (${jobs.length})` },
                { id: 'active', label: `Active (${counts.running + counts.queued})` },
                { id: 'attention', label: `Issues (${counts.attention})` },
                { id: 'done', label: `Completed (${counts.done})` },
              ] as Array<{ id: StatusTab; label: string }>
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  tab === item.id
                    ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(16,24,40,0.06)]'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <span className="text-[11.5px] text-[#6B7280]">
            Updates automatically in real time
          </span>
        </div>

        {filteredJobs.length === 0 ? (
          <div className="p-10 text-center text-[13px] text-[#6B7280]">
            {jobs.length === 0
              ? 'No background jobs yet. Click Generate 3×2 on a Bounty to start the pipeline.'
              : 'No jobs match this filter.'}
          </div>
        ) : (
          <div className="divide-y divide-[#F3F4F6]">
            {filteredJobs.map((job) => {
              const meta = STAGE_META[job.lane] ?? STAGE_META.stats;
              const Icon = meta.icon;
              return (
                <div key={job.id} className="px-5 py-3.5 transition-colors hover:bg-[#FAFAFB]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${meta.accentBg} ${meta.accentText}`}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13.5px] font-semibold text-[#111827]">
                            {meta.title}
                          </span>
                          <span
                            title={job.id}
                            className="rounded bg-[#F3F4F6] px-1.5 py-0.5 font-mono text-[10.5px] text-[#6B7280]"
                          >
                            {shortJobId(job.id)}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[12px] text-[#6B7280]">
                          {meta.description}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <div className="text-right">
                        <div className="text-[11.5px] font-medium text-[#4B5563]">
                          {formatRelativeTime(job.updatedAt)}
                        </div>
                        <div className="text-[10.5px] text-[#9CA3AF]">
                          {job.attempts > 0
                            ? `${job.attempts} attempt${job.attempts === 1 ? '' : 's'}`
                            : 'Pending'}
                        </div>
                      </div>

                      {job.status === 'running' && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11.5px] font-semibold text-indigo-700">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Running
                        </span>
                      )}
                      {job.status === 'queued' && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1 text-[11.5px] font-semibold text-[#4B5563]">
                          <Clock className="h-3 w-3" />
                          Queued
                        </span>
                      )}
                      {job.status === 'done' && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11.5px] font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" />
                          Completed
                        </span>
                      )}
                      {job.status === 'retrying' && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11.5px] font-semibold text-amber-800">
                          <RefreshCw className="h-3 w-3" />
                          Retrying
                        </span>
                      )}
                      {job.status === 'failed' && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-[11.5px] font-semibold text-red-700">
                          <AlertCircle className="h-3 w-3" />
                          Failed
                        </span>
                      )}
                    </div>
                  </div>

                  {job.lastError && (
                    <div className="mt-2.5 ml-12 rounded-lg border border-red-200/80 bg-red-50/70 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-red-800 break-words">
                      {job.lastError}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Daily YouTube API Quotas (clean compact footer section) */}
      <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[13px] font-semibold text-[#111827]">
            Daily YouTube API Quotas
          </h2>
          <span className="text-[11.5px] text-[#6B7280]">
            Resets daily at midnight Pacific Time
          </span>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[
            { label: 'Video Uploads', used: uploadsUsed, cap: 95 },
            { label: 'View Stats Polls', used: statsUsed, cap: 9000 },
            { label: 'Comment Syncs', used: commentsUsed, cap: 1000 },
          ].map((q) => {
            const pct = Math.min(100, Math.round((q.used / q.cap) * 100));
            return (
              <div key={q.label} className="rounded-lg border border-[#F3F4F6] bg-[#FAFAFB] p-3">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-[#374151]">{q.label}</span>
                  <span className="tabular-nums text-[11.5px] font-semibold text-[#111827]">
                    {q.used.toLocaleString()} / {q.cap.toLocaleString()}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E5E7EB]">
                  <div
                    className={`h-full rounded-full ${
                      pct >= 90 ? 'bg-red-500' : 'bg-[#5B5CE6]'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
