import React, { useEffect, useState } from 'react';
import { Check, ListMusic, Plus, X } from 'lucide-react';
import type { Playlist, Track } from '../types/music';
import { CoverArt } from './CoverArt';

interface AddToPlaylistModalProps {
  track: Track | null;
  playlists: Playlist[];
  onClose: () => void;
  onAddToPlaylist: (playlistId: string, track: Track) => void;
  onCreateAndAdd: (playlistName: string, track: Track) => void;
}

export const AddToPlaylistModal: React.FC<AddToPlaylistModalProps> = ({
  track,
  playlists,
  onClose,
  onAddToPlaylist,
  onCreateAndAdd,
}) => {
  const [newName, setNewName] = useState('');

  useEffect(() => {
    if (!track) return;
    setNewName('');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [track, onClose]);

  if (!track) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean) return;
    onCreateAndAdd(clean, track);
    setNewName('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#101018] border border-white/[0.12] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08]">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white">Add to Playlist</h2>
            <p className="text-xs text-zinc-400 truncate mt-0.5">
              {track.title} — {track.artist}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Quick create & add */}
          <form onSubmit={handleCreate} className="flex items-center gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Create new playlist..."
              maxLength={60}
              className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-white/[0.05] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-cyan-400/50"
            />
            <button
              type="submit"
              disabled={!newName.trim()}
              className="min-h-[42px] px-3.5 rounded-xl bg-gradient-to-r from-cyan-500/25 to-purple-500/30 border border-cyan-300/40 disabled:opacity-40 text-cyan-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Create &amp; Add</span>
            </button>
          </form>

          {/* Existing playlists */}
          {playlists.length === 0 ? (
            <div className="py-6 text-center text-xs text-zinc-500">
              No playlists yet — type a name above to create your first one.
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto pulse-scroll space-y-1.5">
              {playlists.map((pl) => {
                const alreadyIn = pl.tracks.some((t) => t.id === track.id);
                const cover = pl.tracks[0]?.coverUrl;
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => {
                      onAddToPlaylist(pl.id, track);
                      onClose();
                    }}
                    className="w-full min-h-[52px] px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] flex items-center gap-3 text-left transition-colors cursor-pointer"
                  >
                    <div className="w-9 h-9 rounded-lg overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
                      {cover ? (
                        <CoverArt src={cover} alt={pl.name} className="w-full h-full" />
                      ) : (
                        <ListMusic className="w-4 h-4 text-rose-400" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-white truncate">{pl.name}</div>
                      <div className="text-[11px] font-mono text-zinc-500 tabular-nums">
                        {pl.tracks.length} {pl.tracks.length === 1 ? 'song' : 'songs'}
                      </div>
                    </div>
                    {alreadyIn ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 shrink-0">
                        <Check className="w-3.5 h-3.5" />
                        Added
                      </span>
                    ) : (
                      <Plus className="w-4 h-4 text-zinc-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
