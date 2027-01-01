import React, { useState } from 'react';
import {
  Check,
  Edit3,
  ListMusic,
  Music2,
  Pause,
  Play,
  Plus,
  Search,
  Shuffle,
  Trash2,
} from 'lucide-react';
import type { Playlist, Track } from '../types/music';
import { formatTime } from '../utils/format';
import { CoverArt } from './CoverArt';
import { TrackRow } from './TrackRow';

interface PlaylistViewProps {
  playlist: Playlist;
  currentTrackId: string | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  likedIds: Set<string>;
  onPlayTrack: (track: Track, contextList?: Track[]) => void;
  onTogglePlay: () => void;
  onPlayShuffleAll: (tracks: Track[]) => void;
  onToggleLike: (trackId: string) => void;
  onPlayNext: (track: Track) => void;
  onAddToQueue: (track: Track) => void;
  onAddToPlaylist: (track: Track) => void;
  onRemoveTrack: (playlistId: string, trackId: string) => void;
  onRenamePlaylist: (playlistId: string, nextName: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onGoToSearch: () => void;
}

export const PlaylistView: React.FC<PlaylistViewProps> = ({
  playlist,
  currentTrackId,
  isPlaying,
  isBuffering = false,
  likedIds,
  onPlayTrack,
  onTogglePlay,
  onPlayShuffleAll,
  onToggleLike,
  onPlayNext,
  onAddToQueue,
  onAddToPlaylist,
  onRemoveTrack,
  onRenamePlaylist,
  onDeletePlaylist,
  onGoToSearch,
}) => {
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(playlist.name);

  const totalSeconds = playlist.tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
  const isThisPlaylistPlaying =
    isPlaying && Boolean(currentTrackId && playlist.tracks.some((t) => t.id === currentTrackId));

  const collageCovers = playlist.tracks
    .map((t) => t.coverUrl)
    .filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx)
    .slice(0, 4);

  const handleCommitRename = () => {
    const clean = draftName.trim();
    if (clean && clean !== playlist.name) {
      onRenamePlaylist(playlist.id, clean);
    } else {
      setDraftName(playlist.name);
    }
    setEditing(false);
  };

  const handleMainPlayClick = () => {
    if (playlist.tracks.length === 0) return;
    if (currentTrackId && playlist.tracks.some((t) => t.id === currentTrackId)) {
      onTogglePlay();
    } else {
      onPlayTrack(playlist.tracks[0], playlist.tracks);
    }
  };

  return (
    <div className="space-y-7">
      {/* Spotify-Style Playlist Header */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-rose-500/[0.14] via-[#12121A] to-purple-500/[0.10] border border-white/[0.08] p-5 md:p-7">
        <div className="flex flex-col sm:flex-row sm:items-end gap-5">
          {/* 2x2 Artwork Mosaic or Single Cover */}
          <div className="w-36 h-36 sm:w-44 sm:h-44 rounded-2xl overflow-hidden bg-[#161622] border border-white/[0.1] shadow-2xl shrink-0">
            {collageCovers.length >= 4 ? (
              <div className="grid grid-cols-2 grid-rows-2 w-full h-full">
                {collageCovers.map((url, idx) => (
                  <CoverArt key={idx} src={url} alt="" className="w-full h-full" />
                ))}
              </div>
            ) : collageCovers.length >= 1 ? (
              <CoverArt src={collageCovers[0]} alt={playlist.name} className="w-full h-full" />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-rose-500/20 to-purple-600/25">
                <ListMusic className="w-14 h-14 text-rose-300/80" />
              </div>
            )}
          </div>

          {/* Playlist Title, Meta & Action Bar */}
          <div className="min-w-0 flex-1 space-y-3">
            <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-rose-300/90 font-semibold">
              Playlist
            </div>

            {editing ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleCommitRename();
                }}
                className="flex items-center gap-2 max-w-md"
              >
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onBlur={handleCommitRename}
                  autoFocus
                  maxLength={60}
                  className="flex-1 min-h-[42px] px-3 rounded-xl bg-black/50 border border-rose-400/50 text-white text-xl font-bold focus:outline-none"
                />
                <button
                  type="submit"
                  className="min-w-[42px] min-h-[42px] rounded-xl bg-rose-500 text-white flex items-center justify-center cursor-pointer"
                  aria-label="Save playlist name"
                >
                  <Check className="w-4 h-4" />
                </button>
              </form>
            ) : (
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white truncate">
                  {playlist.name}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setDraftName(playlist.name);
                    setEditing(true);
                  }}
                  className="min-w-[34px] min-h-[34px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center transition-colors cursor-pointer"
                  aria-label="Rename playlist"
                  title="Rename playlist"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="flex items-center gap-2 text-xs text-zinc-400 font-mono tabular-nums">
              <span>
                {playlist.tracks.length} {playlist.tracks.length === 1 ? 'song' : 'songs'}
              </span>
              {totalSeconds > 0 && (
                <>
                  <span>•</span>
                  <span>{formatTime(totalSeconds)}</span>
                </>
              )}
            </div>

            <div className="pt-1 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={playlist.tracks.length === 0}
                onClick={handleMainPlayClick}
                className="min-h-[44px] px-6 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-40 text-white text-sm font-semibold inline-flex items-center gap-2 active:scale-[0.98] transition-all cursor-pointer shadow-[0_6px_24px_rgba(244,63,94,0.35)]"
              >
                {isThisPlaylistPlaying ? (
                  <>
                    <Pause className="w-4 h-4 fill-current" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    <span>Play</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={playlist.tracks.length < 2}
                onClick={() => onPlayShuffleAll(playlist.tracks)}
                className="min-h-[44px] px-4 rounded-xl bg-white/[0.07] border border-white/[0.1] disabled:opacity-40 text-zinc-100 text-sm font-medium inline-flex items-center gap-2 hover-surface-strong active:scale-[0.98] transition-all cursor-pointer"
              >
                <Shuffle className="w-4 h-4" />
                <span>Shuffle</span>
              </button>

              <button
                type="button"
                onClick={onGoToSearch}
                className="min-h-[44px] px-4 rounded-xl bg-white/[0.05] border border-white/[0.09] text-zinc-200 text-sm font-medium inline-flex items-center gap-2 hover-surface-strong active:scale-[0.98] transition-all cursor-pointer"
              >
                <Search className="w-4 h-4 text-cyan-300" />
                <span>Find Songs</span>
              </button>

              <button
                type="button"
                onClick={() => onDeletePlaylist(playlist.id)}
                className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-zinc-400 hover:text-rose-400 hover:border-rose-500/35 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ml-auto"
                aria-label={`Delete playlist ${playlist.name}`}
              >
                <Trash2 className="w-4 h-4" />
                <span className="hidden sm:inline">Delete</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Playlist Track Rows */}
      {playlist.tracks.length === 0 ? (
        <div className="rounded-2xl bg-white/[0.025] border border-white/[0.07] py-14 px-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center mx-auto">
            <Music2 className="w-6 h-6 text-rose-400" />
          </div>
          <h2 className="text-base font-semibold text-white">This playlist is empty</h2>
          <p className="text-sm text-zinc-400 max-w-sm mx-auto">
            Search for any song or open your Library and tap the{' '}
            <strong className="text-zinc-200">Add to Playlist</strong> icon on a track to save it here.
          </p>
          <button
            type="button"
            onClick={onGoToSearch}
            className="mt-2 min-h-[42px] px-5 rounded-xl bg-gradient-to-r from-cyan-500/20 to-purple-500/25 border border-cyan-300/35 text-cyan-100 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Search className="w-4 h-4" />
            <span>Search Tracks</span>
          </button>
        </div>
      ) : (
        <div className="space-y-1">
          {playlist.tracks.map((track, idx) => (
            <TrackRow
              key={`${playlist.id}-${track.id}-${idx}`}
              track={track}
              index={idx}
              isCurrent={currentTrackId === track.id}
              isPlaying={isPlaying}
              isBuffering={isBuffering}
              isLiked={likedIds.has(track.id)}
              onPlay={() => onPlayTrack(track, playlist.tracks)}
              onToggleLike={() => onToggleLike(track.id)}
              onPlayNext={() => onPlayNext(track)}
              onAddToQueue={() => onAddToQueue(track)}
              onAddToPlaylist={() => onAddToPlaylist(track)}
              onRemove={() => onRemoveTrack(playlist.id, track.id)}
              removeLabel={`Remove ${track.title} from ${playlist.name}`}
            />
          ))}
        </div>
      )}
    </div>
  );
};

interface MobilePlaylistsDirectoryProps {
  playlists: Playlist[];
  currentTrackId: string | null;
  isPlaying: boolean;
  onSelectPlaylist: (playlistId: string) => void;
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
}

export const MobilePlaylistsDirectory: React.FC<MobilePlaylistsDirectoryProps> = ({
  playlists,
  currentTrackId,
  isPlaying,
  onSelectPlaylist,
  onCreatePlaylist,
  onDeletePlaylist,
}) => {
  const [newName, setNewName] = useState('');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean) return;
    onCreatePlaylist(clean);
    setNewName('');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-white tracking-tight">Your Playlists</h1>
        <p className="text-xs text-zinc-400 mt-1">
          Play any playlist seamlessly through the unified global player.
        </p>
      </div>

      {/* Quick Create Bar */}
      <form onSubmit={handleCreate} className="flex items-center gap-2">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New playlist name..."
          maxLength={60}
          className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-white/[0.05] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-rose-400/50"
        />
        <button
          type="submit"
          disabled={!newName.trim()}
          className="min-h-[44px] px-4 rounded-xl bg-rose-500 disabled:opacity-40 text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Create</span>
        </button>
      </form>

      {playlists.length === 0 ? (
        <div className="rounded-2xl bg-white/[0.03] border border-white/[0.07] py-12 px-5 text-center space-y-2">
          <ListMusic className="w-8 h-8 text-zinc-500 mx-auto" />
          <p className="text-sm font-medium text-zinc-300">No playlists yet</p>
          <p className="text-xs text-zinc-500">Create your first playlist above to organize tracks.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {playlists.map((pl) => {
            const hasActive = Boolean(currentTrackId && pl.tracks.some((t) => t.id === currentTrackId));
            const cover = pl.tracks[0]?.coverUrl;
            return (
              <div
                key={pl.id}
                onClick={() => onSelectPlaylist(pl.id)}
                className="flex items-center gap-3.5 p-3 rounded-2xl bg-white/[0.04] border border-white/[0.08] hover:border-white/[0.16] active:scale-[0.99] transition-all cursor-pointer"
              >
                <div className="w-12 h-12 rounded-xl overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
                  {cover ? (
                    <CoverArt src={cover} alt={pl.name} className="w-full h-full" />
                  ) : (
                    <ListMusic className="w-5 h-5 text-rose-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-white truncate">{pl.name}</span>
                    {hasActive && isPlaying && (
                      <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse shrink-0" />
                    )}
                  </div>
                  <div className="text-xs text-zinc-400 font-mono tabular-nums mt-0.5">
                    {pl.tracks.length} {pl.tracks.length === 1 ? 'song' : 'songs'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeletePlaylist(pl.id);
                  }}
                  className="min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center text-zinc-500 hover:text-rose-400 cursor-pointer"
                  aria-label={`Delete ${pl.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
