import React from 'react';
import {
  Heart,
  Library,
  ListMusic,
  Plus,
  Search,
  Server,
} from 'lucide-react';
import type { NavTab, ServerStatus } from '../types/music';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  queueCount: number;
  likedCount: number;
  libraryFilter: 'all' | 'liked';
  onSelectLibraryFilter: (filter: 'all' | 'liked') => void;
  serverStatus: ServerStatus;
  onOpenServerSettings: () => void;
  onImportFiles: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  queueCount,
  likedCount,
  libraryFilter,
  onSelectLibraryFilter,
  serverStatus,
  onOpenServerSettings,
  onImportFiles,
}) => {
  const navItems: { id: NavTab; label: string; icon: React.ReactNode; meta?: string }[] = [
    { id: 'search', label: 'Search', icon: <Search className="w-[18px] h-[18px]" /> },
    { id: 'library', label: 'Library', icon: <Library className="w-[18px] h-[18px]" /> },
    {
      id: 'queue',
      label: 'Queue',
      icon: <ListMusic className="w-[18px] h-[18px]" />,
      meta: String(queueCount),
    },
  ];

  return (
    <aside className="hidden md:flex md:w-[220px] md:shrink-0 flex-col bg-[#0A0A0E] border-r border-white/[0.07] select-none">
      {/* Brand Lockup */}
      <div className="h-16 px-5 flex items-center gap-3 shrink-0">
        <svg className="w-7 h-7 shrink-0" viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <rect width="40" height="40" rx="10" fill="#13131A" />
          <rect x="8" y="15" width="3.5" height="10" rx="1.75" fill="#f43f5e" />
          <rect x="13.5" y="10" width="3.5" height="20" rx="1.75" fill="#fafafa" />
          <rect x="19" y="7" width="3.5" height="26" rx="1.75" fill="#f43f5e" />
          <rect x="24.5" y="12" width="3.5" height="16" rx="1.75" fill="#fafafa" />
          <rect x="30" y="16" width="3.5" height="8" rx="1.75" fill="#fafafa" />
        </svg>
        <span className="text-lg font-extrabold tracking-[0.12em] text-white whitespace-nowrap shrink-0">
          Sonix
        </span>
      </div>

      {/* Primary Navigation */}
      <nav className="px-3 pt-2 space-y-1" aria-label="Primary Navigation">
        {navItems.map((item) => {
          const isActive =
            activeTab === item.id && !(item.id === 'library' && libraryFilter === 'liked');
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 'library') onSelectLibraryFilter('all');
                onSelectTab(item.id);
              }}
              className={`w-full min-h-[44px] px-3 rounded-xl flex items-center justify-between text-sm font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-white/[0.08] text-white'
                  : 'text-zinc-400 hover-surface hover-text-bright'
              }`}
            >
              <span className="flex items-center gap-3">
                <span className={isActive ? 'text-rose-400' : 'text-zinc-400'}>{item.icon}</span>
                <span>{item.label}</span>
              </span>
              {item.meta && (
                <span className="text-xs font-mono tabular-nums text-zinc-500">{item.meta}</span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Collection Shortcuts */}
      <div className="px-3 mt-6 pt-5 border-t border-white/[0.06] space-y-1">
        <div className="px-3 pb-1.5 text-xs font-medium text-zinc-500">Collections</div>
        <button
          type="button"
          onClick={() => {
            onSelectLibraryFilter('liked');
            onSelectTab('library');
          }}
          className={`w-full min-h-[44px] px-3 rounded-xl flex items-center justify-between text-sm font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap ${
            activeTab === 'library' && libraryFilter === 'liked'
              ? 'bg-white/[0.08] text-white'
              : 'text-zinc-400 hover-surface hover-text-bright'
          }`}
        >
          <span className="flex items-center gap-3">
            <Heart
              className={`w-[18px] h-[18px] ${
                activeTab === 'library' && libraryFilter === 'liked'
                  ? 'text-rose-400 fill-rose-400'
                  : 'text-zinc-400'
              }`}
            />
            <span>Favorites</span>
          </span>
          <span className="text-xs font-mono tabular-nums text-zinc-500">{likedCount}</span>
        </button>

        <button
          type="button"
          onClick={onImportFiles}
          className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-sm font-semibold text-cyan-200 bg-gradient-to-r from-cyan-500/15 to-purple-500/20 border border-cyan-300/25 hover:border-cyan-300/45 transition-colors duration-150 cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-[18px] h-[18px] text-cyan-300" />
          <span>Add Song</span>
        </button>
      </div>

      {/* Bottom Server & PWA Controls */}
      <div className="mt-auto p-3 space-y-2 border-t border-white/[0.06]">
        <PWAInstallButton />

        <button
          type="button"
          onClick={onOpenServerSettings}
          className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.07] hover-surface-strong transition-colors text-left flex items-center gap-2.5 cursor-pointer"
        >
          <Server
            className={`w-4 h-4 shrink-0 ${
              serverStatus.connected ? 'text-emerald-400' : 'text-zinc-400'
            }`}
          />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-zinc-200 truncate">
              {serverStatus.connected ? 'LAN Server Active' : 'Server Settings'}
            </div>
            <div className="text-[11px] font-mono text-zinc-500 truncate tabular-nums">
              {serverStatus.baseUrl.replace(/^https?:\/\//, '')}
            </div>
          </div>
        </button>
      </div>
    </aside>
  );
};
