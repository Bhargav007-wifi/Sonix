import React, { useState } from 'react';
import {
  Check,
  Heart,
  Library,
  ListMusic,
  Plus,
  Search,
  Server,
  X,
} from 'lucide-react';
import type { NavTab, Playlist, ServerStatus } from '../types/music';
import { CoverArt } from './CoverArt';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  queueCount: number;
  likedCount: number;
  libraryFilter: 'all' | 'liked';
  onSelectLibraryFilter: (filter: 'all' | 'liked') => void;
  playlists: Playlist[];
  selectedPlaylistId: string | null;
  currentTrackId: string | null;
  isPlaying: boolean;
  onSelectPlaylist: (playlistId: string) => void;
  onCreatePlaylist: (name: string) => void;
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
  playlists,
  selectedPlaylistId,
  currentTrackId,
  isPlaying,
  onSelectPlaylist,
  onCreatePlaylist,
  serverStatus,
  onOpenServerSettings,
  onImportFiles,
}) => {
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState('');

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

  const handleSubmitNew = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draftName.trim();
    if (!clean) return;
    onCreatePlaylist(clean);
    setDraftName('');
    setCreating(false);
  };

  return (
    <aside className="hidden md:flex md:w-[240px] md:shrink-0 flex-col bg-[#0A0A0E] border-r border-white/[0.07] select-none min-h-0">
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
      <nav className="px-3 pt-1 space-y-1 shrink-0" aria-label="Primary Navigation">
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
              className={`w-full min-h-[42px] px-3 rounded-xl flex items-center justify-between text-sm font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap ${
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
      <div className="px-3 mt-4 pt-4 border-t border-white/[0.06] space-y-1 shrink-0">
        <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
          Collections
        </div>
        <button
          type="button"
          onClick={() => {
            onSelectLibraryFilter('liked');
            onSelectTab('library');
          }}
          className={`w-full min-h-[40px] px-3 rounded-xl flex items-center justify-between text-sm font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap ${
            activeTab === 'library' && libraryFilter === 'liked'
              ? 'bg-white/[0.08] text-white'
              : 'text-zinc-400 hover-surface hover-text-bright'
          }`}
        >
          <span className="flex items-center gap-3">
            <Heart
              className={`w-[17px] h-[17px] ${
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
          className="w-full min-h-[40px] px-3 rounded-xl flex items-center gap-3 text-sm font-semibold text-cyan-200 bg-gradient-to-r from-cyan-500/15 to-purple-500/20 border border-cyan-300/25 hover:border-cyan-300/45 transition-colors duration-150 cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-[17px] h-[17px] text-cyan-300" />
          <span>Add Song</span>
        </button>
      </div>

      {/* Spotify-Style YOUR PLAYLISTS Section */}
      <div className="flex-1 min-h-0 flex flex-col px-3 mt-4 pt-4 border-t border-white/[0.06]">
        <div className="px-3 pb-2 flex items-center justify-between shrink-0">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
            Your Playlists
          </span>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="w-6 h-6 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] text-zinc-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            aria-label="Create new playlist"
            title="Create new playlist"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {creating && (
          <form onSubmit={handleSubmitNew} className="px-1 pb-2 flex items-center gap-1 shrink-0">
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setCreating(false);
                  setDraftName('');
                }
              }}
              placeholder="Playlist name..."
              maxLength={60}
              autoFocus
              className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-white/[0.07] border border-white/[0.14] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-rose-400/60"
            />
            <button
              type="submit"
              disabled={!draftName.trim()}
              className="w-7 h-8 rounded-lg bg-rose-500 disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="Confirm create playlist"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                setDraftName('');
              }}
              className="w-7 h-8 rounded-lg bg-white/[0.05] text-zinc-400 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="Cancel"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </form>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto pulse-scroll space-y-0.5 pb-2">
          {playlists.length === 0 ? (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="w-full px-3 py-2.5 rounded-xl border border-dashed border-white/[0.1] text-left text-xs text-zinc-500 hover:text-zinc-300 hover:border-white/[0.2] transition-colors cursor-pointer"
            >
              + Create your first playlist
            </button>
          ) : (
            playlists.map((pl) => {
              const isSelected = activeTab === 'playlist' && selectedPlaylistId === pl.id;
              const isPlayingHere =
                isPlaying && Boolean(currentTrackId && pl.tracks.some((t) => t.id === currentTrackId));
              const cover = pl.tracks[0]?.coverUrl;

              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => onSelectPlaylist(pl.id)}
                  className={`w-full min-h-[40px] px-2.5 py-1.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-white/[0.1] text-white'
                      : 'text-zinc-400 hover-surface hover-text-bright'
                  }`}
                >
                  <div className="w-7 h-7 rounded-md overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
                    {cover ? (
                      <CoverArt src={cover} alt={pl.name} className="w-full h-full" />
                    ) : (
                      <ListMusic className="w-3.5 h-3.5 text-rose-400/80" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium truncate leading-tight">
                      {pl.name}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500 tabular-nums">
                      {pl.tracks.length} {pl.tracks.length === 1 ? 'song' : 'songs'}
                    </div>
                  </div>
                  {isPlayingHere && (
                    <span
                      className="w-2 h-2 rounded-full bg-rose-400 animate-pulse shrink-0"
                      aria-label="Playing from this playlist"
                    />
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Bottom Server & PWA Controls */}
      <div className="mt-auto p-3 space-y-2 border-t border-white/[0.06] shrink-0">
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
