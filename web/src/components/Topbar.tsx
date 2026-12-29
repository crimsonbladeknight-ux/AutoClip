import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  ChevronRight,
  Columns2,
  PanelLeft,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { NavSection } from '../data/types';
import { Select } from './Select';

interface TopbarProps {
  active: NavSection;
  onToggleSidebar: () => void;
  search: string;
  onSearchChange: (val: string) => void;
  onNavigate: (section: NavSection) => void;
  urgentAlerts: number;
}

const SECTION_LABELS: Record<NavSection, { group: string; title: string }> = {
  dashboard: { group: 'Overview', title: 'Dashboard' },
  bounties: { group: 'Overview', title: 'Bounties' },
  studio: { group: 'Overview', title: 'Clip Studio' },
  cost: { group: 'Overview', title: 'Cost & ROI' },
  analytics: { group: 'Operations', title: 'Analytics' },
  channels: { group: 'Operations', title: 'Channels' },
  jobs: { group: 'Operations', title: 'Job Queue' },
};

export function Topbar({
  active,
  onToggleSidebar,
  search,
  onSearchChange,
  onNavigate,
  urgentAlerts,
}: TopbarProps) {
  const crumb = SECTION_LABELS[active];
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [llmProvider, setLlmProvider] = useState<'gemini' | 'anthropic'>('gemini');
  const [llmModel, setLlmModel] = useState('gemini-3.5-flash-lite');

  useEffect(() => {
    let activeReq = true;
    fetch('/api/settings/llm')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { provider?: 'gemini' | 'anthropic'; model?: string } | null) => {
        if (!activeReq || !data) return;
        if (data.provider) setLlmProvider(data.provider);
        if (data.model) setLlmModel(data.model);
      })
      .catch(() => {});
    return () => {
      activeReq = false;
    };
  }, []);

  const handleModelChange = async (value: string) => {
    const [provider, model] = value.split(':') as ['gemini' | 'anthropic', string];
    setLlmProvider(provider);
    setLlmModel(model);
    try {
      await fetch('/api/settings/llm', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, model }),
      });
    } catch {
      // Offline fallback: local selection retained until server reconnects
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between border-b border-[#E5E7EB] bg-white px-5">
      {/* Left: sidebar toggle + breadcrumbs */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Toggle sidebar"
          className="rounded-md p-1.5 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]"
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        <nav className="flex items-center gap-1.5 text-[13px]" aria-label="Breadcrumb">
          <span className="text-[#6B7280]">{crumb.group}</span>
          <ChevronRight className="h-3.5 w-3.5 text-[#9CA3AF]" />
          <span className="font-medium text-[#111827]">{crumb.title}</span>
        </nav>
      </div>

      {/* Right: LLM model selector + search + utility icons */}
      <div className="flex items-center gap-2">
        <div className="hidden md:block">
          <Select
            value={`${llmProvider}:${llmModel}`}
            onChange={(val) => void handleModelChange(val)}
            ariaLabel="Clip generation LLM model"
            title="Switch LLM model (Gemini / Anthropic)"
            size="sm"
            variant="subtle"
            menuAlign="right"
            menuMinWidth={210}
            leadingIcon={<Sparkles className="h-3.5 w-3.5 text-indigo-600" />}
            options={[
              {
                value: 'gemini:gemini-3.5-flash-lite',
                label: 'Gemini 3.5 Flash-Lite',
                group: 'Google Gemini',
              },
              {
                value: 'gemini:gemini-3.8-flash',
                label: 'Gemini 3.8 Flash',
                group: 'Google Gemini',
              },
              {
                value: 'anthropic:claude-sonnet-5-6',
                label: 'Claude Sonnet 5.6',
                group: 'Anthropic Claude',
              },
              {
                value: 'anthropic:claude-haiku-5-5',
                label: 'Claude Haiku 5.5',
                group: 'Anthropic Claude',
              },
            ]}
          />
        </div>

        <div className="relative hidden sm:block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onSearchChange('');
                e.currentTarget.blur();
              }
            }}
            placeholder="Search clips, bounties..."
            aria-label="Search clips and bounties"
            className="h-8 w-56 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] pl-8 pr-12 text-[12px] text-[#111827] placeholder-[#525C6E] transition-colors focus:border-indigo-500 focus:bg-white"
          />
          {search ? (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#525C6E] hover:bg-[#E5E7EB] hover:text-[#111827]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#525C6E]">
              Ctrl K
            </kbd>
          )}
        </div>

        <button
          type="button"
          onClick={() => onNavigate('analytics')}
          aria-label={
            urgentAlerts > 0
              ? `${urgentAlerts} pending 30-minute submission alert`
              : 'Submission alerts'
          }
          title={
            urgentAlerts > 0
              ? `${urgentAlerts} Publication(s) inside 30-min Content Rewards window`
              : 'No urgent submission alerts'
          }
          className="relative inline-flex items-center gap-1 rounded-md p-1.5 text-[#525C6E] hover:bg-[#F3F4F6] hover:text-[#111827]"
        >
          <Bell className="h-4 w-4" />
          {urgentAlerts > 0 && (
            <span className="tabular-nums flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
              {urgentAlerts}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onNavigate('studio')}
          aria-label="Open Split Studio"
          title="Jump to Split Studio"
          className={`rounded-md p-1.5 transition-colors ${
            active === 'studio'
              ? 'bg-indigo-50 text-indigo-700'
              : 'text-[#525C6E] hover:bg-[#F3F4F6] hover:text-[#111827]'
          }`}
        >
          <Columns2 className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
