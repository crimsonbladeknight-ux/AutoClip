import { useState } from 'react';
import { HardDrive, Trash2 } from 'lucide-react';
import type { WorkerJob } from '../data/types';

export interface JobQueueViewProps {
  jobs: WorkerJob[];
  freeDiskBytes: number;
  diskPaused: boolean;
  quota: Record<string, number>;
  onRunCleanup: () => Promise<{ deletedCount: number; freedBytes: number }>;
}

const LANE_LIMITS: Array<{ lane: string; limit: string }> = [
  { lane: 'submit_cr', limit: '4 concurrent (highest priority)' },
  { lane: 'upload', limit: '2 concurrent (max 1 / Channel)' },
  { lane: 'render', limit: '1 concurrent (NVENC GPU)' },
  { lane: 'transcribe', limit: '1 concurrent (WebGPU)' },
  { lane: 'download', limit: '2 concurrent (paused < 5 GB)' },
];

export function JobQueueView({
  jobs,
  freeDiskBytes,
  diskPaused,
  quota,
  onRunCleanup,
}: JobQueueViewProps) {
  const [cleaning, setCleaning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const freeGb = (freeDiskBytes / (1024 * 1024 * 1024)).toFixed(1);

  const uploadsUsed = quota.yt_videos_insert ?? 0;
  const statsUsed = quota.yt_batch_stats ?? 0;
  const commentsUsed = quota.yt_comment_sync ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Job Queue &amp; Local Resources
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Live SQLite WAL worker lanes, midnight-PT YouTube API quota ledger, and automated disk retention cleanup.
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
              ? `Disk guard PAUSED · ${freeGb} GB free (< 5 GB)`
              : `Disk guard OK · ${freeGb} GB free`}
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
                  `Retention cleanup removed ${res.deletedCount} expired file(s), freeing ${mb} MB (Clip Recipes & transcripts preserved).`,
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
            {cleaning ? 'Cleaning...' : 'Run Disk Cleanup'}
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-[13px] text-indigo-900">
          {notice}
        </div>
      )}

      {/* Midnight-PT Quota Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          { label: 'YouTube Uploads (PT day)', used: uploadsUsed, cap: 95 },
          { label: 'Batch Stats Calls (PT day)', used: statsUsed, cap: 9000 },
          { label: 'Comment Sync Units (PT day)', used: commentsUsed, cap: 1000 },
        ].map((q) => (
          <div
            key={q.label}
            className="rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
          >
            <div className="text-[12px] font-medium text-[#6B7280]">{q.label}</div>
            <div className="tabular-nums mt-2 text-[20px] font-semibold text-[#111827]">
              {q.used.toLocaleString()} / {q.cap.toLocaleString()}
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#F3F4F6]">
              <div
                className="h-full rounded-full bg-[#6366F1]"
                style={{ width: `${Math.min(100, (q.used / q.cap) * 100)}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      {/* Lane Concurrency */}
      <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="mb-2.5 text-[13px] font-semibold text-[#111827]">
          Lane Concurrency &amp; Retention Policy
        </div>
        <div className="flex flex-wrap gap-2">
          {LANE_LIMITS.map((l) => (
            <span
              key={l.lane}
              className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1 text-[11.5px] text-[#374151]"
            >
              <strong className="font-mono">{l.lane}</strong>: {l.limit}
            </span>
          ))}
        </div>
      </div>

      {/* Jobs list */}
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
                  <div className="mt-0.5 text-[12px] text-[#6B7280]">{job.detail}</div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-[11.5px] text-[#6B7280]">{job.updatedAt}</span>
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
