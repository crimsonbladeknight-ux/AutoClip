import {
  Bell,
  ChevronRight,
  LayoutGrid,
  PanelLeft,
  Search,
  Sun,
} from 'lucide-react';
import type { NavSection } from '../data/types';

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
  studio: { group: 'Overview', title: 'Split Studio' },
  analytics: { group: 'Overview', title: 'Analytics' },
  bounties: { group: 'Workspace', title: 'Bounties' },
  channels: { group: 'Workspace', title: 'Channels' },
  jobs: { group: 'Workspace', title: 'Job Queue' },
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

      {/* Right: search + utility icons */}
      <div className="flex items-center gap-2">
        <div className="relative hidden sm:block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search clips, bounties..."
            className="h-8 w-52 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] pl-8 pr-11 text-[12px] text-[#111827] placeholder-[#6B7280] transition-colors focus:border-indigo-500 focus:bg-white"
          />
          <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#6B7280]">
            ⌘K
          </kbd>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('analytics')}
          aria-label="Submission alerts"
          className="relative rounded-md p-1.5 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]"
        >
          <Bell className="h-4 w-4" />
          {urgentAlerts > 0 && (
            <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-500" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onNavigate('studio')}
          aria-label="Open Split Studio"
          title="Open Split Studio"
          className="rounded-md p-1.5 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]"
        >
          <LayoutGrid className="h-4 w-4" />
        </button>

        <button
          type="button"
          aria-label="Light theme active"
          title="Light theme"
          className="rounded-md p-1.5 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]"
        >
          <Sun className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
