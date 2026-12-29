import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CheckCircle2,
  Clock,
  DollarSign,
  Eye,
  Link2,
  TrendingUp,
} from 'lucide-react';
import type {
  Channel,
  Clip,
  DailyMetricPoint,
  NavSection,
  ProvidersStatusResponse,
  Publication,
} from '../data/types';

interface DashboardViewProps {
  publications: Publication[];
  channels: Channel[];
  clips: Clip[];
  dailyMetrics: DailyMetricPoint[];
  providersStatus: ProvidersStatusResponse | null;
  onConnectContentRewards: () => Promise<void>;
  onNavigate: (section: NavSection) => void;
}

function formatUsd(cents: number) {
  return `$${(cents / 100).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function formatCompact(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function DashboardView({
  publications,
  channels,
  clips,
  dailyMetrics,
  providersStatus,
  onConnectContentRewards,
  onNavigate,
}: DashboardViewProps) {
  const crConnected = Boolean(providersStatus?.contentRewards.connected);
  const totalEstCents = publications.reduce(
    (sum, p) => sum + p.estNetEarningsCents,
    0,
  );
  const totalSettledCents = publications.reduce(
    (sum, p) => sum + p.settledPayoutCents,
    0,
  );
  const totalViews = publications.reduce((sum, p) => sum + p.views, 0);
  const pendingApproval = clips.reduce(
    (sum, c) =>
      sum + c.versions.filter((v) => v.status === 'pending_approval').length,
    0,
  );
  const approvedSubs = publications.filter(
    (p) => p.submissionStatus === 'approved',
  ).length;
  const approvalRate =
    publications.length > 0
      ? Math.round((approvedSubs / publications.length) * 100)
      : 0;

  // Channel share donut strictly from real SQLite publications
  const channelData = channels
    .map((ch) => {
      const value = publications
        .filter((p) => p.channelId === ch.id)
        .reduce((s, p) => s + p.estNetEarningsCents / 100, 0);
      return {
        name: ch.name,
        handle: ch.handle,
        value: Math.round(value),
        color: ch.color,
      };
    })
    .filter((d) => d.value > 0);

  const totalClips = clips.length;
  const totalVersions = clips.reduce((s, c) => s + c.versions.length, 0);
  const submittedCount = publications.filter(
    (p) => p.submissionStatus === 'pending' || p.submissionStatus === 'approved',
  ).length;
  const base = Math.max(1, totalClips, totalVersions, publications.length);

  const funnelStages = [
    { label: 'Clips generated (deduped)', count: totalClips, pct: Math.round((totalClips / base) * 100) },
    { label: 'Clip Versions rendered', count: totalVersions, pct: Math.round((totalVersions / base) * 100) },
    { label: 'Approved & uploaded', count: publications.length, pct: Math.round((publications.length / base) * 100) },
    { label: 'Submitted within 30m', count: submittedCount, pct: Math.round((submittedCount / base) * 100) },
    { label: 'CR approved & earning', count: approvedSubs, pct: Math.round((approvedSubs / base) * 100) },
  ];

  return (
    <div className="space-y-5">
      {/* Header row matching reference */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Dashboard
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Content Rewards performance, last 30 days. Local SQLite store &amp; live YouTube / MCP sync.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {crConnected ? (
            <button
              type="button"
              onClick={() => onNavigate('bounties')}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[12px] font-medium text-emerald-700 hover:bg-emerald-100/70"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Content Rewards Connected
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void onConnectContentRewards()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#6366F1] px-3 py-1 text-[12px] font-semibold text-white shadow-[0_1px_2px_rgba(16,24,40,0.06)] hover:bg-indigo-600"
            >
              <Link2 className="h-3.5 w-3.5" />
              Connect Content Rewards
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('studio')}
            className="rounded-full border border-[#E5E7EB] bg-white px-3 py-1 text-[12px] font-medium text-[#374151] shadow-[0_1px_2px_rgba(16,24,40,0.04)] hover:bg-[#F9FAFB]"
          >
            Open Split Studio ({pendingApproval} pending)
          </button>
        </div>
      </div>

      {/* 4 KPI cards (interactive shortcuts to their target surfaces) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('analytics')}
          className="rounded-xl border border-[#E5E7EB] bg-white p-5 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-[#D1D5DB] hover:bg-[#FCFCFD]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#4B5563]">
              Est. net earnings
            </span>
            <DollarSign className="h-4 w-4 text-[#6B7280]" />
          </div>
          <div className="tabular-nums mt-4 text-[26px] font-semibold tracking-[-0.02em] text-[#111827]">
            {formatUsd(totalEstCents)}
          </div>
          <div className="mt-1 flex items-center gap-1 text-[12px] font-medium text-emerald-700">
            <TrendingUp className="h-3.5 w-3.5" />
            <span className="tabular-nums">
              {formatUsd(totalSettledCents)} settled · 10% fee applied
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('analytics')}
          className="rounded-xl border border-[#E5E7EB] bg-white p-5 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-[#D1D5DB] hover:bg-[#FCFCFD]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#4B5563]">
              Total views
            </span>
            <Eye className="h-4 w-4 text-[#6B7280]" />
          </div>
          <div className="tabular-nums mt-4 text-[26px] font-semibold tracking-[-0.02em] text-[#111827]">
            {formatCompact(totalViews)}
          </div>
          <div className="mt-1 text-[12px] text-[#525C6E]">
            across {publications.length} active Publications
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('studio')}
          className="rounded-xl border border-[#E5E7EB] bg-white p-5 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-indigo-300 hover:bg-indigo-50/20"
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#4B5563]">
              Pending approval
            </span>
            <Clock className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="tabular-nums mt-4 text-[26px] font-semibold tracking-[-0.02em] text-[#111827]">
            {pendingApproval}
          </div>
          <div className="mt-1 text-[12px] font-medium text-indigo-700">
            Review in Split Studio →
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('analytics')}
          className="rounded-xl border border-[#E5E7EB] bg-white p-5 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-[#D1D5DB] hover:bg-[#FCFCFD]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#4B5563]">
              CR approval rate
            </span>
            <CheckCircle2 className="h-4 w-4 text-[#6B7280]" />
          </div>
          <div className="tabular-nums mt-4 text-[26px] font-semibold tracking-[-0.02em] text-[#111827]">
            {approvalRate}%
          </div>
          <div className="mt-1 text-[12px] text-[#525C6E]">
            upload → approved Submission
          </div>
        </button>
      </div>

      {/* Main charts row: Area chart + Donut chart */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] lg:col-span-7">
          <div className="mb-4">
            <h2 className="text-[15px] font-semibold text-[#111827]">
              Earnings
            </h2>
            <p className="text-[12px] text-[#6B7280]">
              Daily est. net earnings, last 30 days
            </p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={dailyMetrics}
                margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="earningsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366F1" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#6366F1" stopOpacity={0.04} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke="#F3F4F6"
                  strokeDasharray="0"
                  vertical={false}
                />
                <XAxis
                  dataKey="date"
                  tick={{ fill: '#6B7280', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  interval={3}
                />
                <YAxis
                  tick={{ fill: '#6B7280', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `$${v}`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E5E7EB',
                    borderRadius: '8px',
                    fontSize: '12px',
                    boxShadow: '0 4px 12px rgba(16,24,40,0.08)',
                  }}
                  formatter={(value: number) => [`$${value}`, 'Est. Net Earnings']}
                />
                <Area
                  type="linear"
                  dataKey="earningsUsd"
                  stroke="#6366F1"
                  strokeWidth={1.75}
                  fill="url(#earningsFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] lg:col-span-5">
          <div className="mb-2">
            <h2 className="text-[15px] font-semibold text-[#111827]">
              Earnings by channel
            </h2>
            <p className="text-[12px] text-[#6B7280]">
              Share of est. net earnings
            </p>
          </div>
          <div className="h-[210px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={channelData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={58}
                  outerRadius={92}
                  paddingAngle={3}
                  stroke="#FFFFFF"
                  strokeWidth={2}
                >
                  {channelData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E5E7EB',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                  formatter={(value: number) => [`$${value}`, 'Est. Net']}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5">
            {channelData.map((ch) => (
              <div
                key={ch.name}
                className="flex items-center justify-between text-[12px]"
              >
                <span className="flex items-center gap-1.5 truncate text-[#4B5563]">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: ch.color }}
                  />
                  <span className="truncate">{ch.name}</span>
                </span>
                <span className="tabular-nums font-medium text-[#111827]">
                  ${ch.value}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Lower row: Clip Volume bar chart + Submission funnel */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] lg:col-span-7">
          <div className="mb-4">
            <h2 className="text-[15px] font-semibold text-[#111827]">
              Clip volume
            </h2>
            <p className="text-[12px] text-[#6B7280]">
              Shorts published per day, last 30 days
            </p>
          </div>
          <div className="h-[190px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={dailyMetrics}
                margin={{ top: 4, right: 8, left: -24, bottom: 0 }}
              >
                <CartesianGrid
                  stroke="#F3F4F6"
                  strokeDasharray="0"
                  vertical={false}
                />
                <XAxis
                  dataKey="date"
                  tick={{ fill: '#6B7280', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  interval={3}
                />
                <YAxis
                  tick={{ fill: '#6B7280', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E5E7EB',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar
                  dataKey="clipsPublished"
                  name="Clips published"
                  fill="#0EA5E9"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={20}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] lg:col-span-5">
          <div className="mb-4">
            <h2 className="text-[15px] font-semibold text-[#111827]">
              Submission funnel
            </h2>
            <p className="text-[12px] text-[#6B7280]">Last 30 days</p>
          </div>
          <div className="space-y-3">
            {funnelStages.map((stage) => (
              <div key={stage.label}>
                <div className="mb-1 flex items-center justify-between text-[12px]">
                  <span className="text-[#374151]">{stage.label}</span>
                  <span className="tabular-nums font-semibold text-[#111827]">
                    {stage.count}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#F3F4F6]">
                  <div
                    className="h-full rounded-full bg-[#6366F1]"
                    style={{ width: `${stage.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
