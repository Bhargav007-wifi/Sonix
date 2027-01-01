import React, { useMemo } from 'react';
import { Play, Plus, Shuffle, Upload } from 'lucide-react';
import type { Track } from '../types/music';
import { formatTime } from '../utils/format';
import { CoverArt } from './CoverArt';
import { TrackRow } from './TrackRow';

interface LibraryViewProps {
  tracks: Track[];
  customTracks: Track[];
  filter: 'all' | 'liked';
  onChangeFilter: (filter: 'all' | 'liked') => void;
  currentTrackId: string | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  likedIds: Set<string>;
  onPlayTrack: (track: Track, contextList?: Track[]) => void;
  onPlayShuffleAll: (list: Track[]) => void;
  onToggleLike: (trackId: string) => void;
  onPlayNext: (track: Track) => void;
  onAddToQueue: (track: Track) => void;
  onAddToPlaylist: (track: Track) => void;
  onDeleteCustomTrack: (trackId: string) => void;
  onImportFiles: () => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  tracks,
  customTracks,
  filter,
  onChangeFilter,
  currentTrackId,
  isPlaying,
  isBuffering = false,
  likedIds,
  onPlayTrack,
  onPlayShuffleAll,
  onToggleLike,
  onPlayNext,
  onAddToQueue,
  onAddToPlaylist,
  onDeleteCustomTrack,
  onImportFiles,
}) => {
  const visibleTracks = useMemo(() => {
    if (filter === 'liked') {
      return [...customTracks, ...tracks].filter((t) => likedIds.has(t.id));
    }
    return tracks;
  }, [tracks, customTracks, filter, likedIds]);

  // Distinct albums for the horizontal / grid showcase
  const albums = useMemo(() => {
    const map = new Map<string, { album: string; artist: string; coverUrl: string; year: number; tracks: Track[] }>();
    for (const track of tracks) {
      const existing = map.get(track.album);
      if (existing) {
        existing.tracks.push(track);
      } else {
        map.set(track.album, {
          album: track.album,
          artist: track.artist,
          coverUrl: track.coverUrl,
          year: track.year,
          tracks: [track],
        });
      }
    }
    return Array.from(map.values());
  }, [tracks]);

  const totalDurationSec = useMemo(
    () => visibleTracks.reduce((acc, t) => acc + t.duration, 0),
    [visibleTracks]
  );

  const featuredAlbum = albums[0];

  return (
    <div className="space-y-8">
      {/* Editorial Hero Focal Anchor */}
      {featuredAlbum && filter === 'all' && (
        <section className="relative overflow-hidden rounded-2xl bg-[#0F0F15] border border-white/[0.07] p-5 md:p-7">
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <img
              src={featuredAlbum.coverUrl}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-20 blur-3xl scale-125"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0B0B0F] via-[#0B0B0F]/80 to-transparent" />
          </div>

          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center gap-5 md:gap-7">
            <CoverArt
              src={featuredAlbum.coverUrl}
              alt={`${featuredAlbum.album} cover art`}
              className="w-28 h-28 sm:w-36 sm:h-36 md:w-40 md:h-40 rounded-xl shadow-2xl ring-1 ring-white/[0.08] shrink-0"
            />

            <div className="min-w-0 flex-1 space-y-3">
              <div className="text-xs font-medium text-rose-400">Featured Release</div>
              <div>
                <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-white tracking-tight">
                  {featuredAlbum.album}
                </h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-zinc-400">
                  <span className="text-zinc-200 font-medium">{featuredAlbum.artist}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-xs tabular-nums">{featuredAlbum.year}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-xs tabular-nums">
                    {visibleTracks.length} tracks in library
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onPlayTrack(featuredAlbum.tracks[0], tracks)}
                  className="min-h-[44px] px-5 rounded-xl bg-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2 active:scale-[0.98] transition-transform cursor-pointer whitespace-nowrap shadow-[0_6px_24px_rgba(244,63,94,0.3)]"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Play Library</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPlayShuffleAll(visibleTracks)}
                  className="min-h-[44px] px-4 rounded-xl bg-white/[0.07] border border-white/[0.08] text-zinc-100 text-sm font-medium inline-flex items-center gap-2 hover-surface-strong active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                >
                  <Shuffle className="w-4 h-4 text-zinc-300" />
                  <span>Shuffle</span>
                </button>
                <button
                  type="button"
                  onClick={onImportFiles}
                  className="min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-cyan-500/20 to-purple-500/25 border border-cyan-300/35 text-cyan-100 text-sm font-semibold inline-flex items-center gap-2 hover:border-cyan-300/60 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 text-cyan-300" />
                  <span>Add Song</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* My Uploads / Custom Section (IndexedDB Persistent) */}
      {filter === 'all' && (
        <section aria-label="My Uploads and Custom Songs">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg font-semibold text-white tracking-tight">
                My Uploads / Custom
              </h2>
              <span className="text-xs font-mono tabular-nums text-cyan-300/80">
                {customTracks.length} {customTracks.length === 1 ? 'song' : 'songs'}
              </span>
            </div>
            <button
              type="button"
              onClick={onImportFiles}
              className="min-h-[38px] px-3.5 rounded-xl bg-gradient-to-r from-cyan-500/20 to-purple-500/25 border border-cyan-300/30 text-cyan-100 text-xs font-semibold inline-flex items-center gap-1.5 hover:border-cyan-300/55 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 text-cyan-300" />
              <span>Add Song</span>
            </button>
          </div>

          {customTracks.length === 0 ? (
            <button
              type="button"
              onClick={onImportFiles}
              className="w-full rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.025] hover:bg-white/[0.045] hover:border-cyan-300/35 p-5 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-400/20 to-purple-500/25 border border-white/15 flex items-center justify-center shrink-0">
                  <Upload className="w-4 h-4 text-cyan-200" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">
                    Import local MP3/M4A files or paste any link
                  </div>
                  <div className="text-xs text-zinc-400 truncate mt-0.5">
                    Saved offline on your device via IndexedDB — plays instantly anytime
                  </div>
                </div>
              </div>
              <span className="text-xs font-semibold text-cyan-300 shrink-0">+ Add</span>
            </button>
          ) : (
            <div className="rounded-2xl bg-white/[0.025] border border-cyan-300/15 divide-y divide-white/[0.04] p-1">
              {customTracks.map((track, idx) => (
                <TrackRow
                  key={track.id}
                  track={track}
                  index={idx}
                  isCurrent={track.id === currentTrackId}
                  isPlaying={isPlaying}
                  isBuffering={isBuffering}
                  isLiked={likedIds.has(track.id)}
                  onPlay={() => onPlayTrack(track, customTracks)}
                  onToggleLike={() => onToggleLike(track.id)}
                  onPlayNext={() => onPlayNext(track)}
                  onAddToQueue={() => onAddToQueue(track)}
                  onAddToPlaylist={() => onAddToPlaylist(track)}
                  onRemove={() => onDeleteCustomTrack(track.id)}
                  removeLabel="Delete custom song"
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* Albums Grid */}
      {filter === 'all' && albums.length > 0 && (
        <section aria-label="Albums">
          <div className="flex items-baseline justify-between mb-4">
            <h2 className="text-lg font-semibold text-white tracking-tight">Albums</h2>
            <span className="text-xs font-mono tabular-nums text-zinc-500">
              {albums.length} releases
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5 md:gap-4">
            {albums.map((item) => {
              const isAlbumActive = item.tracks.some((t) => t.id === currentTrackId);
              return (
                <button
                  key={item.album}
                  type="button"
                  onClick={() => onPlayTrack(item.tracks[0], item.tracks)}
                  className="group text-left rounded-xl p-2 -m-2 hover-surface transition-colors cursor-pointer"
                >
                  <div className="relative aspect-square w-full rounded-xl overflow-hidden mb-2.5 ring-1 ring-white/[0.06]">
                    <CoverArt
                      src={item.coverUrl}
                      alt={`${item.album} cover art`}
                      className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                    <div
                      className={`absolute bottom-2 right-2 w-10 h-10 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-lg transition-all duration-200 ${
                        isAlbumActive
                          ? 'opacity-100 translate-y-0'
                          : 'opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0'
                      }`}
                    >
                      <Play className="w-4 h-4 fill-current translate-x-[1px]" />
                    </div>
                  </div>
                  <div className="text-sm font-semibold text-zinc-100 truncate">
                    {item.album}
                  </div>
                  <div className="text-xs text-zinc-400 truncate mt-0.5">
                    {item.artist}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Track List with Clean Segmented Filter */}
      <section aria-label="Tracks">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold text-white tracking-tight">
              {filter === 'liked' ? 'Favorites' : 'All Tracks'}
            </h2>
            <span className="text-xs font-mono tabular-nums text-zinc-500">
              {visibleTracks.length} tracks · {Math.round(totalDurationSec / 60)} min
            </span>
          </div>

          <div className="flex items-center gap-2">
            {/* Functional Filter Control */}
            <div className="inline-flex items-center p-1 rounded-xl bg-white/[0.04] border border-white/[0.07]">
              <button
                type="button"
                onClick={() => onChangeFilter('all')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  filter === 'all'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-zinc-400 hover-text-bright'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => onChangeFilter('liked')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  filter === 'liked'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-zinc-400 hover-text-bright'
                }`}
              >
                Favorites
              </button>
            </div>

            <button
              type="button"
              onClick={onImportFiles}
              className="md:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-gradient-to-r from-cyan-500/20 to-purple-500/25 border border-cyan-300/30 text-cyan-200 active:scale-95 transition-transform cursor-pointer"
              aria-label="Add Song"
              title="Add Song"
            >
              <Plus className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>

        {visibleTracks.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-10 text-center">
            <p className="text-sm font-medium text-zinc-300">No favorite tracks yet</p>
            <p className="mt-1 text-xs text-zinc-500">
              Tap the heart icon on any track to save it here.
            </p>
            <button
              type="button"
              onClick={() => onChangeFilter('all')}
              className="mt-4 min-h-[44px] px-4 rounded-xl bg-white/[0.08] text-white text-sm font-medium cursor-pointer"
            >
              Browse All Tracks
            </button>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.04]">
            {visibleTracks.map((track, idx) => (
              <TrackRow
                key={track.id}
                track={track}
                index={idx}
                isCurrent={track.id === currentTrackId}
                isPlaying={isPlaying}
                isBuffering={isBuffering}
                isLiked={likedIds.has(track.id)}
                onPlay={() => onPlayTrack(track, visibleTracks)}
                onToggleLike={() => onToggleLike(track.id)}
                onPlayNext={() => onPlayNext(track)}
                onAddToQueue={() => onAddToQueue(track)}
                onAddToPlaylist={() => onAddToPlaylist(track)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
