import React, { useEffect, useMemo, useState } from 'react';
import { Search as SearchIcon, X } from 'lucide-react';
import { searchTracksApi } from '../services/api';
import type { Track } from '../types/music';
import { TrackRow } from './TrackRow';

interface SearchViewProps {
  allTracks: Track[];
  currentTrackId: string | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  likedIds: Set<string>;
  onPlayTrack: (track: Track, contextList?: Track[]) => void;
  onToggleLike: (trackId: string) => void;
  onPlayNext: (track: Track) => void;
  onAddToQueue: (track: Track) => void;
  onAddToPlaylist: (track: Track) => void;
}

export const SearchView: React.FC<SearchViewProps> = ({
  allTracks,
  currentTrackId,
  isPlaying,
  isBuffering = false,
  likedIds,
  onPlayTrack,
  onToggleLike,
  onPlayNext,
  onAddToQueue,
  onAddToPlaylist,
}) => {
  const [query, setQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState<string>('All');
  const [results, setResults] = useState<Track[]>(allTracks);
  const [isSearching, setIsSearching] = useState(false);

  const genres = useMemo(() => {
    const set = new Set<string>();
    allTracks.forEach((t) => set.add(t.genre));
    return ['All', ...Array.from(set)];
  }, [allTracks]);

  useEffect(() => {
    let cancelled = false;
    const trimmed = query.trim();

    if (!trimmed) {
      const filtered =
        selectedGenre === 'All'
          ? allTracks
          : allTracks.filter((t) => t.genre === selectedGenre);
      setResults(filtered);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { tracks } = await searchTracksApi(trimmed, allTracks, controller.signal);
        if (cancelled || controller.signal.aborted) return;
        const finalTracks =
          selectedGenre === 'All'
            ? tracks
            : tracks.filter((t) => t.genre === selectedGenre);
        setResults(finalTracks);
        setIsSearching(false);
      } catch {
        if (cancelled || controller.signal.aborted) return;
        setIsSearching(false);
      }
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, selectedGenre, allTracks]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold text-white tracking-tight">Search</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Search across your library or connected LAN server by title, artist, album, or genre.
        </p>
      </div>

      {/* Search Input */}
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-zinc-400" />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search tracks, artists, albums..."
          aria-label="Search music library"
          className="w-full min-h-[48px] pl-11 pr-12 rounded-xl bg-[#101016] border border-white/[0.1] text-base md:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-rose-500/70 transition-colors"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-zinc-400 hover-text-bright cursor-pointer"
            aria-label="Clear search query"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Interactive Genre Filter Row */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1">
        {genres.map((genre) => {
          const active = selectedGenre === genre;
          return (
            <button
              key={genre}
              type="button"
              onClick={() => setSelectedGenre(genre)}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'bg-rose-500 text-white'
                  : 'bg-white/[0.04] border border-white/[0.07] text-zinc-300 hover-surface-strong'
              }`}
            >
              {genre}
            </button>
          );
        })}
      </div>

      {/* Results Header */}
      <div className="flex items-baseline justify-between">
        <h2 className="text-base font-semibold text-white">
          {query.trim() ? `Results for "${query.trim()}"` : selectedGenre === 'All' ? 'Browse Catalog' : selectedGenre}
        </h2>
        <span className="text-xs font-mono tabular-nums text-zinc-500">
          {isSearching ? 'Searching...' : `${results.length} tracks`}
        </span>
      </div>

      {results.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-10 text-center">
          <p className="text-sm font-medium text-zinc-300">
            {isSearching ? 'Searching tracks...' : 'No matching tracks found'}
          </p>
          {!isSearching && (
            <p className="mt-1 text-xs text-zinc-500">
              Try a different artist name, album title, or reset the genre filter.
            </p>
          )}
        </div>
      ) : (
        <div className="divide-y divide-white/[0.04]">
          {results.map((track, idx) => (
            <TrackRow
              key={track.id}
              track={track}
              index={idx}
              isCurrent={track.id === currentTrackId}
              isPlaying={isPlaying}
              isBuffering={isBuffering}
              isLiked={likedIds.has(track.id)}
              onPlay={() => onPlayTrack(track, results)}
              onToggleLike={() => onToggleLike(track.id)}
              onPlayNext={() => onPlayNext(track)}
              onAddToQueue={() => onAddToQueue(track)}
              onAddToPlaylist={() => onAddToPlaylist(track)}
            />
          ))}
        </div>
      )}
    </div>
  );
};
