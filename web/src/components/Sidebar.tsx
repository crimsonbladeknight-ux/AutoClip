import {
  Activity,
  BarChart3,
  ChevronsUpDown,
  Columns2,
  DollarSign,
  FolderKanban,
  LayoutDashboard,
  Tv,
} from 'lucide-react';
import type { NavSection } from '../data/types';

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  collapsed: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  pendingApprovalCount: number;
  runningJobsCount: number;
}

const OVERVIEW_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
  { id: 'bounties', label: 'Bounties', icon: FolderKanban },
  { id: 'studio', label: 'Clip Studio', icon: Columns2 },
  { id: 'cost', label: 'Cost & ROI', icon: DollarSign },
];

const WORKSPACE_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: typeof FolderKanban;
}> = [
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'channels', label: 'Channels', icon: Tv },
  { id: 'jobs', label: 'Job Queue', icon: Activity },
];

export function Sidebar({
  active,
  onSelect,
  collapsed,
  mobileOpen,
  onCloseMobile,
  pendingApprovalCount,
  runningJobsCount,
}: SidebarProps) {
  const handleSelect = (section: NavSection) => {
    onSelect(section);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/30 md:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex shrink-0 flex-col border-r border-[#E5E7EB] bg-white transition-[width,transform] duration-150 md:static md:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } ${collapsed ? 'md:w-[68px] w-[240px]' : 'w-[240px]'}`}
      >
      {/* Workspace header */}
      <div className="flex h-14 items-center justify-between border-b border-[#F3F4F6] px-3.5">
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="flex min-w-0 items-center gap-2.5 rounded-lg px-1 py-1 text-left hover:bg-[#F3F4F6]"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#111827] text-xs font-semibold tracking-tight text-white">
            AC
          </span>
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold leading-tight text-[#111827]">
                AutoClip
              </div>
              <div className="truncate text-[11px] leading-tight text-[#6B7280]">
                local-studio
              </div>
            </div>
          )}
        </button>
        {!collapsed && (
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
        )}
      </div>

      {/* Navigation groups */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-4" aria-label="Main navigation">
        {!collapsed && (
          <div className="mb-1.5 px-2.5 text-[11px] font-medium text-[#6B7280]">
            Overview
          </div>
        )}
        <ul className="space-y-0.5">
          {OVERVIEW_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  title={collapsed ? item.label : undefined}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
                    isActive
                      ? 'bg-[#F3F4F6] text-[#111827]'
                      : 'text-[#4B5563] hover:bg-[#F9FAFB] hover:text-[#111827]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-[#111827]' : 'text-[#6B7280]'
                      }`}
                    />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!collapsed && item.id === 'studio' && pendingApprovalCount > 0 && (
                    <span className="tabular-nums rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                      {pendingApprovalCount}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        {!collapsed && (
          <div className="mb-1.5 mt-6 px-2.5 text-[11px] font-medium text-[#525C6E]">
            Workspace
          </div>
        )}
        <ul className={`space-y-0.5 ${collapsed ? 'mt-4' : ''}`}>
          {WORKSPACE_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  title={collapsed ? item.label : undefined}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
                    isActive
                      ? 'bg-[#F3F4F6] text-[#111827]'
                      : 'text-[#4B5563] hover:bg-[#F9FAFB] hover:text-[#111827]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-[#111827]' : 'text-[#6B7280]'
                      }`}
                    />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!collapsed && item.id === 'jobs' && runningJobsCount > 0 && (
                    <span className="tabular-nums rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                      {runningJobsCount}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Operator footer */}
      <div className="border-t border-[#E5E7EB] p-3">
        <div className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F3F4F6] text-[11px] font-semibold text-[#374151]">
              CB
            </span>
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-[12px] font-semibold text-[#111827]">
                  crimsonbladeknight-ux
                </div>
                <div className="truncate text-[11px] text-[#6B7280]">
                  127.0.0.1:4310
                </div>
              </div>
            )}
          </div>
          {!collapsed && (
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
          )}
        </div>
      </div>
    </aside>
    </>
  );
}
