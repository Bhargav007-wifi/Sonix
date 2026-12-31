import React from 'react';
import {
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { RepeatMode, Track } from '../types/music';
import { CoverArt } from './CoverArt';
import { SeekBar } from './SeekBar';

interface DesktopPlayerBarProps {
  currentTrack: Track | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  isMuted: boolean;
  isLiked: boolean;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  onToggleLike: () => void;
  onOpenQueue: () => void;
  onOpenNowPlaying: () => void;
}

export const DesktopPlayerBar: React.FC<DesktopPlayerBarProps> = ({
  currentTrack,
  isPlaying,
  isBuffering = false,
  currentTime,
  duration,
  shuffle,
  repeat,
  volume,
  isMuted,
  isLiked,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onVolumeChange,
  onToggleMute,
  onToggleLike,
  onOpenQueue,
  onOpenNowPlaying,
}) => {
  return (
    <footer className="hidden md:grid grid-cols-[minmax(220px,1fr)_minmax(340px,1.5fr)_minmax(200px,1fr)] items-center gap-4 h-[84px] px-5 bg-[#0A0A0E]/95 backdrop-blur-md border-t border-white/[0.07] shrink-0 select-none">
      {/* Left: Track Info */}
      <div className="flex items-center gap-3.5 min-w-0">
        {currentTrack ? (
          <>
            <button
              type="button"
              onClick={onOpenNowPlaying}
              className="relative group shrink-0 rounded-lg overflow-hidden cursor-pointer focus-visible:ring-2 focus-visible:ring-rose-500"
              aria-label="Expand Now Playing view"
            >
              <CoverArt
                src={currentTrack.coverUrl}
                alt={`${currentTrack.album} cover art`}
                className="w-[52px] h-[52px] rounded-lg"
              />
              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <Maximize2 className="w-4 h-4 text-white" />
              </div>
            </button>
            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={onOpenNowPlaying}
                className="block max-w-full text-left text-sm font-semibold text-white truncate hover-text-bright cursor-pointer"
              >
                {currentTrack.title}
              </button>
              <div className="text-xs text-zinc-400 truncate mt-0.5">
                {currentTrack.artist}
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleLike}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                isLiked ? 'text-rose-500' : 'text-zinc-500 hover-text-bright'
              }`}
              aria-label={isLiked ? 'Remove from Favorites' : 'Add to Favorites'}
            >
              <Heart className={`w-[18px] h-[18px] ${isLiked ? 'fill-current' : ''}`} />
            </button>
          </>
        ) : (
          <div className="text-xs text-zinc-500">Select a track to begin playback</div>
        )}
      </div>

      {/* Center: Transport & Seek Bar */}
      <div className="flex flex-col items-center justify-center gap-1 max-w-[600px] w-full mx-auto">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleShuffle}
            className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full transition-colors cursor-pointer ${
              shuffle ? 'text-rose-400' : 'text-zinc-400 hover-text-bright'
            }`}
            aria-label="Toggle shuffle"
            aria-pressed={shuffle}
          >
            <Shuffle className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onPrev}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full text-zinc-200 hover-text-bright active:scale-95 transition-transform cursor-pointer"
            aria-label="Previous track"
          >
            <SkipBack className="w-[18px] h-[18px] fill-current" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            className="w-10 h-10 flex items-center justify-center rounded-full bg-white text-zinc-950 hover:scale-[1.04] active:scale-95 transition-transform cursor-pointer shadow-md"
            aria-label={isBuffering ? 'Loading audio' : isPlaying ? 'Pause' : 'Play'}
          >
            {isBuffering ? (
              <Loader2 className="w-[18px] h-[18px] animate-spin text-zinc-950" />
            ) : isPlaying ? (
              <Pause className="w-[18px] h-[18px] fill-current" />
            ) : (
              <Play className="w-[18px] h-[18px] fill-current translate-x-[1px]" />
            )}
          </button>

          <button
            type="button"
            onClick={onNext}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full text-zinc-200 hover-text-bright active:scale-95 transition-transform cursor-pointer"
            aria-label="Next track"
          >
            <SkipForward className="w-[18px] h-[18px] fill-current" />
          </button>

          <button
            type="button"
            onClick={onCycleRepeat}
            className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full transition-colors cursor-pointer ${
              repeat !== 'off' ? 'text-rose-400' : 'text-zinc-400 hover-text-bright'
            }`}
            aria-label={`Repeat mode: ${repeat}`}
          >
            {repeat === 'one' ? (
              <Repeat1 className="w-4 h-4" />
            ) : (
              <Repeat className="w-4 h-4" />
            )}
          </button>
        </div>

        <SeekBar currentTime={currentTime} duration={duration} onSeek={onSeek} size="compact" />
      </div>

      {/* Right: Queue, Volume & Expand */}
      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={onOpenQueue}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full text-zinc-400 hover-text-bright cursor-pointer"
          aria-label="Open queue"
          title="Queue"
        >
          <ListMusic className="w-[18px] h-[18px]" />
        </button>

        <button
          type="button"
          onClick={onToggleMute}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full text-zinc-400 hover-text-bright cursor-pointer"
          aria-label={isMuted || volume === 0 ? 'Unmute' : 'Mute'}
        >
          {isMuted || volume === 0 ? (
            <VolumeX className="w-[18px] h-[18px]" />
          ) : (
            <Volume2 className="w-[18px] h-[18px]" />
          )}
        </button>

        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={isMuted ? 0 : volume}
          onChange={(e) => onVolumeChange(Number(e.target.value))}
          aria-label="Volume"
          className="w-24 h-1 accent-rose-500 bg-white/15 rounded-full cursor-pointer"
        />

        <button
          type="button"
          onClick={onOpenNowPlaying}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full text-zinc-400 hover-text-bright cursor-pointer"
          aria-label="Open full screen player"
          title="Full screen player"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
      </div>
    </footer>
  );
};
