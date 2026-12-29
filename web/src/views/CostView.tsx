import { useEffect, useState } from 'react';
import {
  Cpu,
  DollarSign,
  RefreshCw,
  Save,
  TrendingUp,
} from 'lucide-react';
import {
  apiGetCostRates,
  apiGetCostSummary,
  apiUpdateCostRate,
} from '../data/api';
import type { CostSummaryResponse, ModelCostRate } from '../data/types';

function fmtUsd(n: number) {
  return `$${n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })}`;
}

export function CostView() {
  const [summary, setSummary] = useState<CostSummaryResponse | null>(null);
  const [rates, setRates] = useState<ModelCostRate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingRates, setEditingRates] = useState<
    Record<string, { input: string; output: string; cacheRead: string }>
  >({});

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [sum, rt] = await Promise.all([
        apiGetCostSummary(),
        apiGetCostRates(),
      ]);
      setSummary(sum);
      setRates(rt.rates);
      const nextEdits: Record<
        string,
        { input: string; output: string; cacheRead: string }
      > = {};
      for (const r of rt.rates) {
        nextEdits[r.model] = {
          input: String(r.inputPerMtokUsd),
          output: String(r.outputPerMtokUsd),
          cacheRead: String(r.cacheReadPerMtokUsd),
        };
      }
      setEditingRates(nextEdits);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const totals = summary?.totals;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827]">
            Cost &amp; ROI Ledger
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Metered LLM token spend per model, Bounty, and Clip compared against Content Rewards earnings.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-[12px] font-medium text-[#374151] hover:bg-[#F9FAFB]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
          Cost API not reachable yet: {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] text-emerald-800">
          {notice}
        </div>
      )}

      {/* 4 KPI cards matching dashboard aesthetic */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#4B5563]">
              Total AI spend
            </span>
            <DollarSign className="h-4 w-4 text-[#9CA3AF]" />
          </div>
          <div className="tabular-nums mt-4 text-[26px] font-semibold tracking-[-0.02em] text-[#111827]">
            {fmtUsd(totals?.totalCostUsd ?? 0)}
          </div>
          <div className="tabular-nums mt-1 text-[12px] text-[#6B7280]">
            {(totals?.totalInputTokens ?? 0).toLocaleString()} in ·{' '}
            {(totals?.totalOutputTokens ?? 0).toLocaleString()} out
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#4B5563]">
              Total earnings
            </span>
            <TrendingUp className="h-4 w-4 text-[#9CA3AF]" />
          </div>
          <div className="tabular-nums mt-4 text-[26px] font-semibold tracking-[-0.02em] text-[#111827]">
            {fmtUsd(totals?.totalEarningsUsd ?? 0)}
          </div>
          <div className="mt-1 text-[12px] text-[#6B7280]">
            Est. net from Publications
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#4B5563]">
              Net ROI
            </span>
            <DollarSign className="h-4 w-4 text-[#9CA3AF]" />
          </div>
          <div
            className={`tabular-nums mt-4 text-[26px] font-semibold tracking-[-0.02em] ${
              (totals?.netRoiUsd ?? 0) >= 0
                ? 'text-emerald-700'
                : 'text-red-700'
            }`}
          >
            {fmtUsd(totals?.netRoiUsd ?? 0)}
          </div>
          <div className="mt-1 text-[12px] text-[#6B7280]">
            Earnings minus AI spend
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#4B5563]">
              ROI multiple
            </span>
            <Cpu className="h-4 w-4 text-[#9CA3AF]" />
          </div>
          <div className="tabular-nums mt-4 text-[26px] font-semibold tracking-[-0.02em] text-[#111827]">
            {totals?.roiMultiple != null ? `${totals.roiMultiple.toFixed(1)}×` : '—'}
          </div>
          <div className="tabular-nums mt-1 text-[12px] text-[#6B7280]">
            across {totals?.totalCalls ?? 0} LLM calls
          </div>
        </div>
      </div>

      {/* Cost by Model + ROI by Bounty */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="border-b border-[#F3F4F6] px-5 py-3.5">
            <h2 className="text-[15px] font-semibold text-[#111827]">
              Spend by Model
            </h2>
          </div>
          {!summary || summary.byModel.length === 0 ? (
            <div className="p-6 text-[12.5px] text-[#6B7280]">
              No metered LLM calls recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280]">
                    <th className="px-4 py-2.5">Model</th>
                    <th className="px-4 py-2.5 text-right">Calls</th>
                    <th className="px-4 py-2.5 text-right">Tokens</th>
                    <th className="px-4 py-2.5 text-right">Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F6]">
                  {summary.byModel.map((m) => (
                    <tr key={`${m.provider}:${m.model}`}>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-[#111827]">
                          {m.model}
                        </div>
                        <div className="text-[11px] text-[#6B7280]">
                          {m.provider}
                        </div>
                      </td>
                      <td className="tabular-nums px-4 py-2.5 text-right">
                        {m.calls}
                      </td>
                      <td className="tabular-nums px-4 py-2.5 text-right text-[#4B5563]">
                        {(m.inputTokens + m.outputTokens).toLocaleString()}
                      </td>
                      <td className="tabular-nums px-4 py-2.5 text-right font-semibold text-[#111827]">
                        {fmtUsd(m.costUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="border-b border-[#F3F4F6] px-5 py-3.5">
            <h2 className="text-[15px] font-semibold text-[#111827]">
              ROI by Bounty
            </h2>
          </div>
          {!summary || summary.byBounty.length === 0 ? (
            <div className="p-6 text-[12.5px] text-[#6B7280]">
              No Bounty cost records yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280]">
                    <th className="px-4 py-2.5">Bounty</th>
                    <th className="px-4 py-2.5 text-right">Spend</th>
                    <th className="px-4 py-2.5 text-right">Earnings</th>
                    <th className="px-4 py-2.5 text-right">Net ROI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F6]">
                  {summary.byBounty.map((b) => (
                    <tr key={b.bountyId}>
                      <td className="px-4 py-2.5 font-medium text-[#111827]">
                        {b.bountyName}
                      </td>
                      <td className="tabular-nums px-4 py-2.5 text-right">
                        {fmtUsd(b.costUsd)}
                      </td>
                      <td className="tabular-nums px-4 py-2.5 text-right">
                        {fmtUsd(b.earningsUsd)}
                      </td>
                      <td
                        className={`tabular-nums px-4 py-2.5 text-right font-semibold ${
                          b.netRoiUsd >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {fmtUsd(b.netRoiUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ROI by Clip */}
      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="border-b border-[#F3F4F6] px-5 py-3.5">
          <h2 className="text-[15px] font-semibold text-[#111827]">
            ROI by Clip
          </h2>
        </div>
        {!summary || summary.byClip.length === 0 ? (
          <div className="p-6 text-[12.5px] text-[#6B7280]">
            No Clip-level cost records yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280]">
                  <th className="px-4 py-2.5">Clip Hook</th>
                  <th className="px-4 py-2.5 text-right">Versions</th>
                  <th className="px-4 py-2.5 text-right">Views</th>
                  <th className="px-4 py-2.5 text-right">Spend</th>
                  <th className="px-4 py-2.5 text-right">Net ROI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6]">
                {summary.byClip.map((c) => (
                  <tr key={c.clipId}>
                    <td className="px-4 py-2.5 font-medium text-[#111827]">
                      {c.hook || c.clipId}
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right">
                      {c.versionCount}
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right">
                      {c.views.toLocaleString()}
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right">
                      {fmtUsd(c.costUsd)}
                    </td>
                    <td
                      className={`tabular-nums px-4 py-2.5 text-right font-semibold ${
                        c.netRoiUsd >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {fmtUsd(c.netRoiUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Model Pricing Overrides */}
      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="border-b border-[#F3F4F6] px-5 py-3.5">
          <h2 className="text-[15px] font-semibold text-[#111827]">
            Model Pricing Rates ($ / 1M tokens)
          </h2>
          <p className="text-[12px] text-[#6B7280]">
            Override default provider rates locally in SQLite if your billing tier changes.
          </p>
        </div>
        {rates.length === 0 ? (
          <div className="p-6 text-[12.5px] text-[#6B7280]">
            No model rate catalog loaded.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280]">
                  <th className="px-4 py-2.5">Model</th>
                  <th className="px-4 py-2.5">Input $/1M</th>
                  <th className="px-4 py-2.5">Output $/1M</th>
                  <th className="px-4 py-2.5">Cache Read $/1M</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6]">
                {rates.map((r) => {
                  const ed = editingRates[r.model] ?? {
                    input: String(r.inputPerMtokUsd),
                    output: String(r.outputPerMtokUsd),
                    cacheRead: String(r.cacheReadPerMtokUsd),
                  };
                  return (
                    <tr key={r.model}>
                      <td className="px-4 py-2.5">
                        <span className="font-semibold text-[#111827]">
                          {r.model}
                        </span>
                        {r.isOverride && (
                          <span className="ml-2 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                            override
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          type="number"
                          step="0.01"
                          value={ed.input}
                          onChange={(e) =>
                            setEditingRates((prev) => ({
                              ...prev,
                              [r.model]: { ...ed, input: e.target.value },
                            }))
                          }
                          className="h-8 w-24 rounded-md border border-[#E5E7EB] px-2 text-[12px]"
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          type="number"
                          step="0.01"
                          value={ed.output}
                          onChange={(e) =>
                            setEditingRates((prev) => ({
                              ...prev,
                              [r.model]: { ...ed, output: e.target.value },
                            }))
                          }
                          className="h-8 w-24 rounded-md border border-[#E5E7EB] px-2 text-[12px]"
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          type="number"
                          step="0.01"
                          value={ed.cacheRead}
                          onChange={(e) =>
                            setEditingRates((prev) => ({
                              ...prev,
                              [r.model]: { ...ed, cacheRead: e.target.value },
                            }))
                          }
                          className="h-8 w-24 rounded-md border border-[#E5E7EB] px-2 text-[12px]"
                        />
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            const updated = await apiUpdateCostRate({
                              model: r.model,
                              inputPerMtokUsd: Number(ed.input),
                              outputPerMtokUsd: Number(ed.output),
                              cacheReadPerMtokUsd: Number(ed.cacheRead),
                            });
                            setRates(updated.rates);
                            setNotice(`Saved custom pricing override for ${r.model}.`);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#111827] hover:bg-[#F9FAFB]"
                        >
                          <Save className="h-3 w-3" />
                          Save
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
