import React from 'react';
import { Trash2 } from 'lucide-react';
import type { Track } from '../types/music';
import { TrackRow } from './TrackRow';

interface QueueViewProps {
  queue: Track[];
  currentIndex: number;
  isPlaying: boolean;
  isBuffering?: boolean;
  likedIds: Set<string>;
  onSelectQueueIndex: (track: Track, queueList: Track[]) => void;
  onToggleLike: (trackId: string) => void;
  onRemoveFromQueue: (index: number) => void;
  onClearUpcoming: () => void;
}

export const QueueView: React.FC<QueueViewProps> = ({
  queue,
  currentIndex,
  isPlaying,
  isBuffering = false,
  likedIds,
  onSelectQueueIndex,
  onToggleLike,
  onRemoveFromQueue,
  onClearUpcoming,
}) => {
  const currentTrack = queue[currentIndex] ?? null;
  const upcoming = queue
    .map((track, idx) => ({ track, originalIndex: idx }))
    .filter(({ originalIndex }) => originalIndex > currentIndex);

  const history = queue
    .map((track, idx) => ({ track, originalIndex: idx }))
    .filter(({ originalIndex }) => originalIndex < currentIndex);

  return (
    <div className="space-y-8">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-white tracking-tight">Queue</h1>
          <p className="mt-1 text-sm text-zinc-400 font-mono tabular-nums">
            {queue.length} tracks in session
          </p>
        </div>

        {upcoming.length > 0 && (
          <button
            type="button"
            onClick={onClearUpcoming}
            className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.05] border border-white/[0.08] text-xs font-medium text-zinc-300 hover-surface-strong inline-flex items-center gap-2 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5 text-zinc-400" />
            <span>Clear Up Next</span>
          </button>
        )}
      </div>

      {/* Now Playing Section */}
      {currentTrack && (
        <section aria-label="Now Playing">
          <h2 className="text-xs font-semibold text-rose-400 mb-2.5">Now Playing</h2>
          <div className="rounded-2xl bg-white/[0.03] border border-white/[0.07] p-1">
            <TrackRow
              track={currentTrack}
              index={currentIndex}
              isCurrent={true}
              isPlaying={isPlaying}
              isBuffering={isBuffering}
              isLiked={likedIds.has(currentTrack.id)}
              onPlay={() => onSelectQueueIndex(currentTrack, queue)}
              onToggleLike={() => onToggleLike(currentTrack.id)}
            />
          </div>
        </section>
      )}

      {/* Up Next Section */}
      <section aria-label="Up Next">
        <div className="flex items-baseline justify-between mb-2.5">
          <h2 className="text-base font-semibold text-white">Up Next</h2>
          <span className="text-xs font-mono tabular-nums text-zinc-500">
            {upcoming.length} upcoming
          </span>
        </div>

        {upcoming.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-8 text-center">
            <p className="text-sm font-medium text-zinc-300">No upcoming tracks</p>
            <p className="mt-1 text-xs text-zinc-500">
              Tap the queue button on any track in Library or Search to line it up next.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.04]">
            {upcoming.map(({ track, originalIndex }) => (
              <TrackRow
                key={`${track.id}-${originalIndex}`}
                track={track}
                index={originalIndex}
                isCurrent={false}
                isPlaying={isPlaying}
                isLiked={likedIds.has(track.id)}
                onPlay={() => onSelectQueueIndex(track, queue)}
                onToggleLike={() => onToggleLike(track.id)}
                onRemove={() => onRemoveFromQueue(originalIndex)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Earlier in Queue */}
      {history.length > 0 && (
        <section aria-label="Played Earlier">
          <h2 className="text-sm font-semibold text-zinc-400 mb-2">Played Earlier</h2>
          <div className="divide-y divide-white/[0.04] opacity-75">
            {history.map(({ track, originalIndex }) => (
              <TrackRow
                key={`${track.id}-hist-${originalIndex}`}
                track={track}
                index={originalIndex}
                isCurrent={false}
                isPlaying={isPlaying}
                isLiked={likedIds.has(track.id)}
                onPlay={() => onSelectQueueIndex(track, queue)}
                onToggleLike={() => onToggleLike(track.id)}
                onRemove={() => onRemoveFromQueue(originalIndex)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
