import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Heart,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import type { RepeatMode, Track } from '../types/music';
import { CoverArt } from './CoverArt';
import { SeekBar } from './SeekBar';

interface NowPlayingSheetProps {
  open: boolean;
  onClose: () => void;
  track: Track | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  isLiked: boolean;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: () => void;
  onOpenQueue: () => void;
}

export const NowPlayingSheet: React.FC<NowPlayingSheetProps> = ({
  open,
  onClose,
  track,
  isPlaying,
  isBuffering = false,
  currentTime,
  duration,
  shuffle,
  repeat,
  isLiked,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onOpenQueue,
}) => {
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const touchStartYRef = useRef<number | null>(null);
  const touchStartTimeRef = useRef<number>(0);

  // Close on Escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Reset drag state whenever sheet opens/closes
  useEffect(() => {
    setDragOffsetY(0);
    setIsDragging(false);
    touchStartYRef.current = null;
  }, [open]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    // Do not hijack drag if user is interacting with the seek slider
    const target = e.target as HTMLElement | null;
    if (target?.closest('[role="slider"]')) return;
    touchStartYRef.current = e.touches[0].clientY;
    touchStartTimeRef.current = performance.now();
    setIsDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStartYRef.current === null) return;
    const deltaY = e.touches[0].clientY - touchStartYRef.current;
    if (deltaY > 0) {
      setDragOffsetY(deltaY);
    } else {
      setDragOffsetY(0);
    }
  };

  const handleTouchEnd = () => {
    if (touchStartYRef.current === null) return;
    const elapsed = Math.max(1, performance.now() - touchStartTimeRef.current);
    const velocity = dragOffsetY / elapsed; // px per ms
    const shouldClose = dragOffsetY > 115 || (dragOffsetY > 45 && velocity > 0.45);

    touchStartYRef.current = null;
    setIsDragging(false);
    setDragOffsetY(0);
    if (shouldClose) {
      onClose();
    }
  };

  const transformValue = open
    ? `translate3d(0, ${dragOffsetY}px, 0)`
    : 'translate3d(0, 100%, 0)';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Now Playing"
      aria-hidden={!open}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      style={{
        transform: transformValue,
        transition: isDragging
          ? 'none'
          : 'transform 320ms cubic-bezier(0.16, 1, 0.3, 1)',
      }}
      className={`fixed inset-0 z-[60] h-[100dvh] w-full bg-[#070709] will-change-transform flex flex-col overflow-hidden select-none ${
        open ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
    >
      {/* Subtle Ambient Artwork Backdrop */}
      {track && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <img
            src={track.coverUrl}
            alt=""
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-25 blur-3xl scale-110"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#070709]/65 via-[#070709]/85 to-[#070709]" />
        </div>
      )}

      {/* Foreground Sheet Content */}
      <div className="relative z-10 flex flex-col h-full w-full max-w-lg mx-auto px-6 pt-[calc(env(safe-area-inset-top)+10px)] pb-[calc(env(safe-area-inset-bottom)+24px)] justify-between">
        {/* Top Handle & Header */}
        <div className="shrink-0">
          <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-3" aria-hidden="true" />
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-full text-zinc-300 hover-text-bright active:scale-90 transition-transform cursor-pointer"
              aria-label="Close Now Playing"
            >
              <ChevronDown className="w-6 h-6" />
            </button>

            <div className="min-w-0 text-center">
              <div className="text-xs font-medium text-zinc-400">Playing from Library</div>
              <div className="text-xs font-semibold text-zinc-100 truncate max-w-[200px] mt-0.5">
                {track?.album ?? 'Sonix'}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenQueue();
              }}
              className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-zinc-300 hover-text-bright active:scale-90 transition-transform cursor-pointer"
              aria-label="View Queue"
            >
              <ListMusic className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Large Album Artwork */}
        <div className="flex-1 min-h-0 flex items-center justify-center py-5">
          {track && (
            <div className="relative w-full max-w-[330px] aspect-square max-h-full">
              <CoverArt
                src={track.coverUrl}
                alt={`${track.album} album artwork`}
                className={`w-full h-full rounded-2xl shadow-[0_24px_60px_rgba(0,0,0,0.65)] ring-1 ring-white/[0.08] will-change-transform transition-transform duration-300 ${
                  isPlaying ? 'scale-100' : 'scale-[0.94]'
                }`}
              />
            </div>
          )}
        </div>

        {/* Track Info, Scrubber & Transport Controls */}
        <div className="shrink-0 space-y-5">
          {/* Title / Artist / Like */}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-2xl font-bold text-white truncate tracking-tight">
                {track?.title ?? 'Nothing Playing'}
              </h2>
              <div className="mt-1 flex items-center gap-2 text-sm text-zinc-400 truncate">
                <span className="truncate">{track?.artist ?? 'Select a track'}</span>
                {track?.bitrate && (
                  <>
                    <span aria-hidden="true">Â·</span>
                    <span className="font-mono text-xs text-zinc-500 shrink-0">
                      {track.bitrate}
                    </span>
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onToggleLike}
              className={`min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full active:scale-90 transition-transform cursor-pointer ${
                isLiked ? 'text-rose-500' : 'text-zinc-400 hover-text-bright'
              }`}
              aria-label={isLiked ? 'Remove from Favorites' : 'Save to Favorites'}
            >
              <Heart className={`w-6 h-6 ${isLiked ? 'fill-current' : ''}`} />
            </button>
          </div>

          {/* Full Draggable Seek Bar */}
          <SeekBar currentTime={currentTime} duration={duration} onSeek={onSeek} size="large" />

          {/* Shuffle / Prev / Play-Pause / Next / Repeat */}
          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={onToggleShuffle}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full active:scale-90 transition-transform cursor-pointer ${
                shuffle ? 'text-rose-400' : 'text-zinc-400 hover-text-bright'
              }`}
              aria-label="Toggle shuffle"
              aria-pressed={shuffle}
            >
              <Shuffle className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={onPrev}
              className="min-w-[48px] min-h-[48px] flex items-center justify-center rounded-full text-white active:scale-90 transition-transform cursor-pointer"
              aria-label="Previous track"
            >
              <SkipBack className="w-7 h-7 fill-current" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              className="w-16 h-16 flex items-center justify-center rounded-full bg-white text-zinc-950 shadow-[0_8px_30px_rgba(255,255,255,0.2)] active:scale-95 transition-transform cursor-pointer"
              aria-label={isBuffering ? 'Loading audio' : isPlaying ? 'Pause' : 'Play'}
            >
              {isBuffering ? (
                <Loader2 className="w-7 h-7 animate-spin text-zinc-950" />
              ) : isPlaying ? (
                <Pause className="w-7 h-7 fill-current" />
              ) : (
                <Play className="w-7 h-7 fill-current translate-x-[2px]" />
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              className="min-w-[48px] min-h-[48px] flex items-center justify-center rounded-full text-white active:scale-90 transition-transform cursor-pointer"
              aria-label="Next track"
            >
              <SkipForward className="w-7 h-7 fill-current" />
            </button>

            <button
              type="button"
              onClick={onCycleRepeat}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full active:scale-90 transition-transform cursor-pointer ${
                repeat !== 'off' ? 'text-rose-400' : 'text-zinc-400 hover-text-bright'
              }`}
              aria-label={`Repeat mode: ${repeat}`}
            >
              {repeat === 'one' ? (
                <Repeat1 className="w-5 h-5" />
              ) : (
                <Repeat className="w-5 h-5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
