import React from 'react';
import {
  Disc3,
  Library,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Search,
  SkipForward,
} from 'lucide-react';
import type { NavTab, Track } from '../types/music';
import { CoverArt } from './CoverArt';

interface MobileBottomDockProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  currentTrack: Track | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  currentTime: number;
  duration: number;
  onTogglePlay: () => void;
  onNext: () => void;
  onOpenNowPlaying: () => void;
}

export const MobileBottomDock: React.FC<MobileBottomDockProps> = ({
  activeTab,
  onSelectTab,
  currentTrack,
  isPlaying,
  isBuffering = false,
  currentTime,
  duration,
  onTogglePlay,
  onNext,
  onOpenNowPlaying,
}) => {
  const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  const tabs: { id: NavTab; label: string; icon: React.ReactNode }[] = [
    { id: 'search', label: 'Search', icon: <Search className="w-[20px] h-[20px]" /> },
    { id: 'library', label: 'Library', icon: <Library className="w-[20px] h-[20px]" /> },
    { id: 'playlists', label: 'Playlists', icon: <Disc3 className="w-[20px] h-[20px]" /> },
    { id: 'queue', label: 'Queue', icon: <ListMusic className="w-[20px] h-[20px]" /> },
  ];

  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 select-none">
      {/* Compact Mini-Player Docked Directly Above Bottom Nav */}
      {currentTrack && (
        <div className="relative bg-[#0E0E14]/92 backdrop-blur-md border-t border-white/[0.08]">
          {/* Thin 2px GPU-composited progress line along top edge */}
          <div className="absolute top-0 left-0 right-0 h-[2px] bg-white/10 overflow-hidden pointer-events-none">
            <div
              className="h-full w-full bg-rose-500 origin-left will-change-transform"
              style={{ transform: `scaleX(${progress})` }}
            />
          </div>

          <div className="flex items-center h-[60px] pl-3 pr-1.5 gap-2.5">
            {/* Tap area to slide up Full-Screen Now Playing sheet */}
            <button
              type="button"
              onClick={onOpenNowPlaying}
              className="flex-1 min-w-0 min-h-[44px] flex items-center gap-3 text-left active:opacity-80 transition-opacity cursor-pointer"
              aria-label={`Open Now Playing for ${currentTrack.title} by ${currentTrack.artist}`}
            >
              <CoverArt
                src={currentTrack.coverUrl}
                alt={`${currentTrack.album} cover art`}
                className="w-10 h-10 rounded-lg shrink-0 shadow-sm"
              />
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-white truncate leading-tight">
                  {currentTrack.title}
                </div>
                <div className="text-xs text-zinc-400 truncate mt-0.5 leading-tight">
                  {currentTrack.artist}
                </div>
              </div>
            </button>

            {/* Touch-sized 44x44 Play/Pause & Next controls */}
            <div className="flex items-center shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePlay();
                }}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-white active:scale-90 transition-transform cursor-pointer"
                aria-label={isBuffering ? 'Loading audio' : isPlaying ? 'Pause' : 'Play'}
              >
                {isBuffering ? (
                  <Loader2 className="w-[22px] h-[22px] animate-spin text-rose-400" />
                ) : isPlaying ? (
                  <Pause className="w-[22px] h-[22px] fill-current" />
                ) : (
                  <Play className="w-[22px] h-[22px] fill-current translate-x-[1px]" />
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onNext();
                }}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-zinc-300 active:scale-90 active:text-white transition-transform cursor-pointer"
                aria-label="Next track"
              >
                <SkipForward className="w-[21px] h-[21px] fill-current" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sleek Glassy Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Navigation"
        className="backdrop-blur-md bg-black/70 border-t border-white/[0.08] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-4 h-[56px]">
          {tabs.map((tab) => {
            const isActive =
              activeTab === tab.id || (tab.id === 'playlists' && activeTab === 'playlist');
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`min-h-[44px] min-w-[44px] flex flex-col items-center justify-center gap-1 transition-colors duration-150 active:scale-95 cursor-pointer ${
                  isActive ? 'text-rose-400' : 'text-zinc-400'
                }`}
                aria-current={isActive ? 'page' : undefined}
              >
                {tab.icon}
                <span className="text-[11px] font-medium tracking-tight leading-none whitespace-nowrap">
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
