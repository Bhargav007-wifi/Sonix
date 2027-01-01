import React from 'react';
import { Heart, ListEnd, ListMusic, ListPlus, Loader2, Pause, Play, Trash2 } from 'lucide-react';
import type { Track } from '../types/music';
import { formatTime } from '../utils/format';
import { CoverArt } from './CoverArt';

interface TrackRowProps {
  track: Track;
  index: number;
  isCurrent: boolean;
  isPlaying: boolean;
  isBuffering?: boolean;
  isLiked: boolean;
  onPlay: () => void;
  onToggleLike: () => void;
  onPlayNext?: () => void;
  onAddToQueue?: () => void;
  onAddToPlaylist?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
}

export const TrackRow: React.FC<TrackRowProps> = ({
  track,
  index,
  isCurrent,
  isPlaying,
  isBuffering = false,
  isLiked,
  onPlay,
  onToggleLike,
  onPlayNext,
  onAddToQueue,
  onAddToPlaylist,
  onRemove,
  removeLabel = 'Remove from queue',
}) => {
  return (
    <div
      className={`group flex items-center gap-3 px-2.5 md:px-3.5 py-2 min-h-[62px] rounded-xl transition-colors duration-150 ${
        isCurrent ? 'bg-white/[0.07]' : 'hover-surface'
      }`}
    >
      {/* Desktop Track Number / Playing Equalizer */}
      <div className="hidden md:flex w-6 justify-center shrink-0">
        {isCurrent && isPlaying ? (
          <div className="flex items-end gap-[2px] h-3.5" aria-label="Now playing">
            <span className="w-[2.5px] h-full bg-rose-500 rounded-full eq-bar-1" />
            <span className="w-[2.5px] h-full bg-rose-500 rounded-full eq-bar-2" />
            <span className="w-[2.5px] h-full bg-rose-500 rounded-full eq-bar-3" />
          </div>
        ) : (
          <span
            className={`text-xs font-mono tabular-nums ${
              isCurrent ? 'text-rose-400 font-semibold' : 'text-zinc-500'
            }`}
          >
            {(index + 1).toString().padStart(2, '0')}
          </span>
        )}
      </div>

      {/* Main Clickable Track Area */}
      <button
        type="button"
        onClick={onPlay}
        className="flex-1 min-w-0 min-h-[44px] flex items-center gap-3 text-left cursor-pointer active:opacity-80 transition-opacity"
      >
        <div className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0">
          <CoverArt
            src={track.coverUrl}
            alt={`${track.album} cover art`}
            className="w-full h-full"
          />
          {isCurrent && (
            <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
              {isBuffering ? (
                <Loader2 className="w-4 h-4 text-rose-400 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-4 h-4 text-rose-400 fill-current" />
              ) : (
                <Play className="w-4 h-4 text-white fill-current translate-x-[1px]" />
              )}
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div
            className={`text-[15px] md:text-sm font-semibold truncate leading-snug ${
              isCurrent ? 'text-rose-400' : 'text-zinc-100'
            }`}
          >
            {track.title}
          </div>
          <div className="flex items-center gap-1.5 text-xs text-zinc-400 truncate mt-0.5">
            <span className="truncate">{track.artist}</span>
            <span className="hidden sm:inline text-zinc-600" aria-hidden="true">
              ·
            </span>
            <span className="hidden sm:inline truncate text-zinc-500">{track.album}</span>
          </div>
        </div>
      </button>

      {/* Desktop Audio Spec Metadata (unboxed text, zero pills) */}
      <div className="hidden lg:block w-28 text-right text-xs font-mono text-zinc-500 truncate shrink-0">
        {track.bitrate ?? track.genre}
      </div>

      {/* Duration (tabular-nums) */}
      <div className="hidden sm:block w-12 text-right text-xs font-mono tabular-nums text-zinc-400 shrink-0">
        {formatTime(track.duration)}
      </div>

      {/* Touch-Sized Action Controls (44x44 minimum) */}
      <div className="flex items-center shrink-0 -mr-1">
        <button
          type="button"
          onClick={onToggleLike}
          className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full active:scale-90 transition-transform cursor-pointer ${
            isLiked ? 'text-rose-500' : 'text-zinc-500 hover-text-bright'
          }`}
          aria-label={isLiked ? `Remove ${track.title} from Favorites` : `Like ${track.title}`}
        >
          <Heart className={`w-[18px] h-[18px] ${isLiked ? 'fill-current' : ''}`} />
        </button>

        {onPlayNext && (
          <button
            type="button"
            onClick={onPlayNext}
            className="min-w-[40px] min-h-[44px] flex items-center justify-center rounded-full text-zinc-500 hover:text-cyan-300 active:scale-90 transition-transform cursor-pointer"
            aria-label={`Play ${track.title} next`}
            title="Play next"
          >
            <ListEnd className="w-[17px] h-[17px]" />
          </button>
        )}

        {onAddToQueue && (
          <button
            type="button"
            onClick={onAddToQueue}
            className="min-w-[40px] min-h-[44px] flex items-center justify-center rounded-full text-zinc-500 hover-text-bright active:scale-90 transition-transform cursor-pointer"
            aria-label={`Add ${track.title} to queue`}
            title="Add to queue"
          >
            <ListPlus className="w-[18px] h-[18px]" />
          </button>
        )}

        {onAddToPlaylist && (
          <button
            type="button"
            onClick={onAddToPlaylist}
            className="min-w-[40px] min-h-[44px] flex items-center justify-center rounded-full text-zinc-500 hover:text-purple-300 active:scale-90 transition-transform cursor-pointer"
            aria-label={`Add ${track.title} to playlist`}
            title="Add to playlist"
          >
            <ListMusic className="w-[17px] h-[17px]" />
          </button>
        )}

        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            className="min-w-[40px] min-h-[44px] flex items-center justify-center rounded-full text-zinc-500 hover:text-rose-400 active:scale-90 transition-transform cursor-pointer"
            aria-label={`${removeLabel}: ${track.title}`}
            title={removeLabel}
          >
            <Trash2 className="w-[18px] h-[18px]" />
          </button>
        )}
      </div>
    </div>
  );
};
