import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Server, WifiOff } from 'lucide-react';
import { AddSongModal } from './components/AddSongModal';
import { AddToPlaylistModal } from './components/AddToPlaylistModal';
import { DesktopPlayerBar } from './components/DesktopPlayerBar';
import { LibraryView } from './components/LibraryView';
import { MobileBottomDock } from './components/MobileBottomDock';
import { NowPlayingSheet } from './components/NowPlayingSheet';
import { MobilePlaylistsDirectory, PlaylistView } from './components/PlaylistView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { QueueView } from './components/QueueView';
import { SearchView } from './components/SearchView';
import { ServerSettingsModal } from './components/ServerSettingsModal';
import { Sidebar } from './components/Sidebar';
import { PlayerProvider, usePlayer } from './context/PlayerContext';
import { INITIAL_CATALOG } from './data/catalog';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  checkServerHealth,
  fetchLibraryTracks,
  getApiBaseUrl,
  getSavedCustomHost,
  setSavedCustomHost,
  shouldAttemptLanFetch,
} from './services/api';
import {
  deleteCustomTrack,
  loadCustomTracks,
  revokeAllCustomTrackUrls,
} from './services/customTracksDb';
import {
  createPlaylistObject,
  loadPlaylists,
  savePlaylists,
} from './services/playlistsStore';
import type { NavTab, Playlist, ServerStatus, Track } from './types/music';

function SonixShell() {
  const player = usePlayer();

  const [activeTab, setActiveTab] = useState<NavTab>('library');
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'liked'>('all');
  const [libraryTracks, setLibraryTracks] = useState<Track[]>(INITIAL_CATALOG);
  const [customTracks, setCustomTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>(() => loadPlaylists());
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [playlistModalTrack, setPlaylistModalTrack] = useState<Track | null>(null);
  const [addSongOpen, setAddSongOpen] = useState(false);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [serverStatus, setServerStatus] = useState<ServerStatus>({
    baseUrl: getApiBaseUrl(),
    isCustom: Boolean(getSavedCustomHost()),
    connected: false,
    checking: false,
    latencyMs: null,
    error: null,
  });

  const toastTimerRef = useRef<number | null>(null);
  const isOnline = useOnlineStatus();

  const allLibraryTracks = useMemo(
    () => [...customTracks, ...libraryTracks],
    [customTracks, libraryTracks]
  );

  // Persist playlists cleanly whenever they change
  useEffect(() => {
    savePlaylists(playlists);
  }, [playlists]);

  // Hydrate custom local files & saved link tracks from IndexedDB on launch,
  // and rebind fresh blob URLs for any local uploads referenced inside playlists.
  useEffect(() => {
    let active = true;
    loadCustomTracks().then((tracks) => {
      if (!active || tracks.length === 0) return;
      setCustomTracks(tracks);
      const byId = new Map(tracks.map((t) => [t.id, t]));
      setPlaylists((prev) =>
        prev.map((pl) => ({
          ...pl,
          tracks: pl.tracks.map((t) => byId.get(t.id) ?? t),
        }))
      );
    });
    return () => {
      active = false;
      revokeAllCustomTrackUrls();
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2400);
  }, []);

  const syncWithServer = useCallback(
    async (announce = false) => {
      setServerStatus((prev) => ({
        ...prev,
        baseUrl: getApiBaseUrl(),
        isCustom: Boolean(getSavedCustomHost()),
        checking: true,
      }));

      const health = await checkServerHealth();
      setServerStatus({
        baseUrl: health.baseUrl,
        isCustom: Boolean(getSavedCustomHost()),
        connected: health.connected,
        checking: false,
        latencyMs: health.latencyMs,
        error: health.error,
      });

      if (health.connected) {
        const { tracks, fromServer } = await fetchLibraryTracks();
        if (fromServer && tracks.length > 0) {
          setLibraryTracks(tracks);
          if (announce) showToast(`Connected to ${health.baseUrl}`);
        }
      } else if (announce) {
        showToast('Server unreachable — using built-in catalog');
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (shouldAttemptLanFetch()) {
      syncWithServer(false);
    }
  }, [syncWithServer]);

  const handleSaveHost = useCallback(
    async (host: string) => {
      setSavedCustomHost(host);
      await syncWithServer(true);
    },
    [syncWithServer]
  );

  const handleResetAutoHost = useCallback(async () => {
    setSavedCustomHost('');
    await syncWithServer(true);
  }, [syncWithServer]);

  const handleAddToQueue = useCallback(
    (track: Track) => {
      player.addToQueue(track);
      showToast(`Added "${track.title}" to queue`);
    },
    [player, showToast]
  );

  const handlePlayNext = useCallback(
    (track: Track) => {
      player.playNextInQueue(track);
      showToast(`Playing "${track.title}" next`);
    },
    [player, showToast]
  );

  const handleOpenAddToPlaylist = useCallback((track: Track) => {
    setPlaylistModalTrack(track);
  }, []);

  const handleCreatePlaylist = useCallback(
    (name: string) => {
      const created = createPlaylistObject(name);
      setPlaylists((prev) => [created, ...prev]);
      setSelectedPlaylistId(created.id);
      setActiveTab('playlist');
      showToast(`Created playlist "${created.name}"`);
    },
    [showToast]
  );

  const handleAddTrackToPlaylist = useCallback(
    (playlistId: string, track: Track) => {
      let alreadyExisted = false;
      let targetName = 'playlist';
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          targetName = pl.name;
          if (pl.tracks.some((t) => t.id === track.id)) {
            alreadyExisted = true;
            return pl;
          }
          return { ...pl, tracks: [...pl.tracks, track] };
        })
      );
      showToast(
        alreadyExisted
          ? `"${track.title}" is already in ${targetName}`
          : `Added "${track.title}" to ${targetName}`
      );
    },
    [showToast]
  );

  const handleCreatePlaylistAndAdd = useCallback(
    (name: string, track: Track) => {
      const created = createPlaylistObject(name);
      created.tracks = [track];
      setPlaylists((prev) => [created, ...prev]);
      setSelectedPlaylistId(created.id);
      showToast(`Added "${track.title}" to "${created.name}"`);
    },
    [showToast]
  );

  const handleRemoveTrackFromPlaylist = useCallback(
    (playlistId: string, trackId: string) => {
      setPlaylists((prev) =>
        prev.map((pl) =>
          pl.id === playlistId
            ? { ...pl, tracks: pl.tracks.filter((t) => t.id !== trackId) }
            : pl
        )
      );
      showToast('Removed song from playlist');
    },
    [showToast]
  );

  const handleRenamePlaylist = useCallback(
    (playlistId: string, nextName: string) => {
      setPlaylists((prev) =>
        prev.map((pl) => (pl.id === playlistId ? { ...pl, name: nextName } : pl))
      );
      showToast(`Renamed playlist to "${nextName}"`);
    },
    [showToast]
  );

  const handleDeletePlaylist = useCallback(
    (playlistId: string) => {
      setPlaylists((prev) => prev.filter((pl) => pl.id !== playlistId));
      if (selectedPlaylistId === playlistId) {
        setSelectedPlaylistId(null);
        setActiveTab('library');
      }
      showToast('Deleted playlist');
    },
    [selectedPlaylistId, showToast]
  );

  const handleSelectPlaylist = useCallback((playlistId: string) => {
    setSelectedPlaylistId(playlistId);
    setActiveTab('playlist');
  }, []);

  const handleShuffleAll = useCallback(
    (list: Track[]) => {
      if (list.length === 0) return;
      const shuffled = [...list];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      player.playTrack(shuffled[0], shuffled);
    },
    [player]
  );

  const handleOpenAddSong = useCallback(() => {
    setAddSongOpen(true);
  }, []);

  const handleCustomTracksAdded = useCallback(
    (added: Track[], playFirst: boolean) => {
      if (added.length === 0) return;
      setCustomTracks((prev) => {
        const addedIds = new Set(added.map((t) => t.id));
        return [...added, ...prev.filter((t) => !addedIds.has(t.id))];
      });
      if (playFirst) {
        player.playTrack(added[0], [...added, ...customTracks, ...libraryTracks]);
      }
      showToast(
        added.length === 1
          ? `Added "${added[0].title}" to My Uploads`
          : `Added ${added.length} songs to My Uploads`
      );
    },
    [customTracks, libraryTracks, player, showToast]
  );

  const handleDeleteCustomTrack = useCallback(
    async (trackId: string) => {
      await deleteCustomTrack(trackId);
      setCustomTracks((prev) => prev.filter((t) => t.id !== trackId));
      showToast('Removed song from device storage');
    },
    [showToast]
  );

  const selectedPlaylist = useMemo(
    () => playlists.find((pl) => pl.id === selectedPlaylistId) ?? null,
    [playlists, selectedPlaylistId]
  );

  const isCurrentLiked = player.currentTrack
    ? player.likedIds.has(player.currentTrack.id)
    : false;

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#070709] text-zinc-100 overflow-hidden">
      {/* Primary Workspace Row: Spotify-Style Left Sidebar + Fluid Scrollable Main */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          queueCount={player.queue.length}
          likedCount={player.likedIds.size}
          libraryFilter={libraryFilter}
          onSelectLibraryFilter={setLibraryFilter}
          playlists={playlists}
          selectedPlaylistId={selectedPlaylistId}
          currentTrackId={player.currentTrack?.id ?? null}
          isPlaying={player.isPlaying}
          onSelectPlaylist={handleSelectPlaylist}
          onCreatePlaylist={handleCreatePlaylist}
          serverStatus={serverStatus}
          onOpenServerSettings={() => setServerModalOpen(true)}
          onImportFiles={handleOpenAddSong}
        />

        <main className="flex-1 min-w-0 h-full overflow-y-auto pulse-scroll">
          {/* Mobile Header */}
          <header className="md:hidden flex items-center justify-between gap-3 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <svg className="w-7 h-7 shrink-0" viewBox="0 0 40 40" fill="none" aria-hidden="true">
                <rect width="40" height="40" rx="10" fill="#13131A" />
                <rect x="8" y="15" width="3.5" height="10" rx="1.75" fill="#f43f5e" />
                <rect x="13.5" y="10" width="3.5" height="20" rx="1.75" fill="#fafafa" />
                <rect x="19" y="7" width="3.5" height="26" rx="1.75" fill="#f43f5e" />
                <rect x="24.5" y="12" width="3.5" height="16" rx="1.75" fill="#fafafa" />
                <rect x="30" y="16" width="3.5" height="8" rx="1.75" fill="#fafafa" />
              </svg>
              <span className="text-base font-extrabold tracking-[0.12em] text-white whitespace-nowrap shrink-0">
                Sonix
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleOpenAddSong}
                className="min-h-[40px] px-3 flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500/20 to-purple-500/25 border border-cyan-300/35 text-cyan-100 text-xs font-semibold active:scale-95 transition-transform cursor-pointer"
                aria-label="Add Song"
              >
                <Plus className="w-3.5 h-3.5 text-cyan-300" />
                <span>Add</span>
              </button>
              <PWAInstallButton compact />
              <button
                type="button"
                onClick={() => setServerModalOpen(true)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-white/[0.04] border border-white/[0.07] text-zinc-300 active:scale-95 transition-transform cursor-pointer"
                aria-label="Server IP Settings"
              >
                <Server
                  className={`w-[18px] h-[18px] ${
                    serverStatus.connected ? 'text-emerald-400' : 'text-zinc-300'
                  }`}
                />
              </button>
            </div>
          </header>

          {/* Desktop Top Utility Bar (renders Install App button when Chromium supports PWA install) */}
          <div className="hidden md:flex items-center justify-end max-w-6xl mx-auto px-8 pt-5 empty:hidden">
            <PWAInstallButton compact />
          </div>

          {/* Offline Notice Banner */}
          {!isOnline && (
            <div className="mx-4 md:mx-8 mt-2 md:mt-6 rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 flex items-center gap-2.5 text-xs text-amber-200">
              <WifiOff className="w-4 h-4 shrink-0 text-amber-400" />
              <span>Offline mode — local catalog and cached playback remain available.</span>
            </div>
          )}

          {/* Active Tab Content */}
          <div className="max-w-6xl mx-auto px-4 md:px-8 pt-2 md:pt-8 pb-[144px] md:pb-10">
            {activeTab === 'library' && (
              <LibraryView
                tracks={libraryTracks}
                customTracks={customTracks}
                filter={libraryFilter}
                onChangeFilter={setLibraryFilter}
                currentTrackId={player.currentTrack?.id ?? null}
                isPlaying={player.isPlaying}
                isBuffering={player.isBuffering}
                likedIds={player.likedIds}
                onPlayTrack={player.playTrack}
                onPlayShuffleAll={handleShuffleAll}
                onToggleLike={player.toggleLike}
                onPlayNext={handlePlayNext}
                onAddToQueue={handleAddToQueue}
                onAddToPlaylist={handleOpenAddToPlaylist}
                onDeleteCustomTrack={handleDeleteCustomTrack}
                onImportFiles={handleOpenAddSong}
              />
            )}

            {activeTab === 'search' && (
              <SearchView
                allTracks={allLibraryTracks}
                currentTrackId={player.currentTrack?.id ?? null}
                isPlaying={player.isPlaying}
                isBuffering={player.isBuffering}
                likedIds={player.likedIds}
                onPlayTrack={player.playTrack}
                onToggleLike={player.toggleLike}
                onPlayNext={handlePlayNext}
                onAddToQueue={handleAddToQueue}
                onAddToPlaylist={handleOpenAddToPlaylist}
              />
            )}

            {activeTab === 'playlist' && selectedPlaylist && (
              <PlaylistView
                playlist={selectedPlaylist}
                currentTrackId={player.currentTrack?.id ?? null}
                isPlaying={player.isPlaying}
                isBuffering={player.isBuffering}
                likedIds={player.likedIds}
                onPlayTrack={player.playTrack}
                onTogglePlay={player.togglePlay}
                onPlayShuffleAll={handleShuffleAll}
                onToggleLike={player.toggleLike}
                onPlayNext={handlePlayNext}
                onAddToQueue={handleAddToQueue}
                onAddToPlaylist={handleOpenAddToPlaylist}
                onRemoveTrack={handleRemoveTrackFromPlaylist}
                onRenamePlaylist={handleRenamePlaylist}
                onDeletePlaylist={handleDeletePlaylist}
                onGoToSearch={() => setActiveTab('search')}
              />
            )}

            {(activeTab === 'playlists' || (activeTab === 'playlist' && !selectedPlaylist)) && (
              <MobilePlaylistsDirectory
                playlists={playlists}
                currentTrackId={player.currentTrack?.id ?? null}
                isPlaying={player.isPlaying}
                onSelectPlaylist={handleSelectPlaylist}
                onCreatePlaylist={handleCreatePlaylist}
                onDeletePlaylist={handleDeletePlaylist}
              />
            )}

            {activeTab === 'queue' && (
              <QueueView
                queue={player.queue}
                currentIndex={player.currentIndex}
                isPlaying={player.isPlaying}
                isBuffering={player.isBuffering}
                likedIds={player.likedIds}
                onSelectQueueIndex={player.playTrack}
                onToggleLike={player.toggleLike}
                onRemoveFromQueue={player.removeFromQueue}
                onClearUpcoming={player.clearUpcomingQueue}
              />
            )}
          </div>
        </main>
      </div>

      {/* Desktop Bottom Player Bar */}
      <DesktopPlayerBar
        currentTrack={player.currentTrack}
        isPlaying={player.isPlaying}
        isBuffering={player.isBuffering}
        currentTime={player.currentTime}
        duration={player.duration}
        shuffle={player.shuffle}
        repeat={player.repeat}
        volume={player.volume}
        isMuted={player.isMuted}
        isLiked={isCurrentLiked}
        onTogglePlay={player.togglePlay}
        onPrev={player.playPrev}
        onNext={() => player.playNext(false)}
        onSeek={player.seek}
        onToggleShuffle={player.toggleShuffle}
        onCycleRepeat={player.cycleRepeat}
        onVolumeChange={player.setVolume}
        onToggleMute={player.toggleMute}
        onToggleLike={() => player.currentTrack && player.toggleLike(player.currentTrack.id)}
        onOpenQueue={() => setActiveTab('queue')}
        onOpenNowPlaying={() => setNowPlayingOpen(true)}
      />

      {/* Mobile Compact Mini-Player + Bottom Nav */}
      <MobileBottomDock
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        currentTrack={player.currentTrack}
        isPlaying={player.isPlaying}
        isBuffering={player.isBuffering}
        currentTime={player.currentTime}
        duration={player.duration}
        onTogglePlay={player.togglePlay}
        onNext={() => player.playNext(false)}
        onOpenNowPlaying={() => setNowPlayingOpen(true)}
      />

      {/* Full-Screen Now Playing Sheet */}
      <NowPlayingSheet
        open={nowPlayingOpen}
        onClose={() => setNowPlayingOpen(false)}
        track={player.currentTrack}
        isPlaying={player.isPlaying}
        isBuffering={player.isBuffering}
        currentTime={player.currentTime}
        duration={player.duration}
        shuffle={player.shuffle}
        repeat={player.repeat}
        isLiked={isCurrentLiked}
        onTogglePlay={player.togglePlay}
        onPrev={player.playPrev}
        onNext={() => player.playNext(false)}
        onSeek={player.seek}
        onToggleShuffle={player.toggleShuffle}
        onCycleRepeat={player.cycleRepeat}
        onToggleLike={() => player.currentTrack && player.toggleLike(player.currentTrack.id)}
        onOpenQueue={() => setActiveTab('queue')}
      />

      {/* Liquid-Glass + Add Song Modal */}
      <AddSongModal
        open={addSongOpen}
        onClose={() => setAddSongOpen(false)}
        onTracksAdded={handleCustomTracksAdded}
      />

      {/* Add Track to Playlist Modal */}
      <AddToPlaylistModal
        track={playlistModalTrack}
        playlists={playlists}
        onClose={() => setPlaylistModalTrack(null)}
        onAddToPlaylist={handleAddTrackToPlaylist}
        onCreateAndAdd={handleCreatePlaylistAndAdd}
      />

      {/* Server IP Settings Modal */}
      <ServerSettingsModal
        open={serverModalOpen}
        onClose={() => setServerModalOpen(false)}
        serverStatus={serverStatus}
        onSaveHost={handleSaveHost}
        onResetAuto={handleResetAutoHost}
        onRetryConnection={() => syncWithServer(true)}
      />

      {/* Non-Blocking Action Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[132px] md:bottom-24 left-1/2 -translate-x-1/2 z-[70] px-4 py-2.5 rounded-xl bg-[#16161E] border border-white/[0.12] text-xs font-medium text-zinc-100 shadow-2xl whitespace-nowrap pointer-events-none"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <PlayerProvider initialTracks={INITIAL_CATALOG}>
      <SonixShell />
    </PlayerProvider>
  );
}
