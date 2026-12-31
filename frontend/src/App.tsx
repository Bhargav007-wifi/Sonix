import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Server, WifiOff } from 'lucide-react';
import { DesktopPlayerBar } from './components/DesktopPlayerBar';
import { LibraryView } from './components/LibraryView';
import { MobileBottomDock } from './components/MobileBottomDock';
import { NowPlayingSheet } from './components/NowPlayingSheet';
import { PWAInstallButton } from './components/PWAInstallButton';
import { QueueView } from './components/QueueView';
import { SearchView } from './components/SearchView';
import { ServerSettingsModal } from './components/ServerSettingsModal';
import { Sidebar } from './components/Sidebar';
import { INITIAL_CATALOG } from './data/catalog';
import { useAudioPlayer } from './hooks/useAudioPlayer';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  checkServerHealth,
  fetchLibraryTracks,
  getApiBaseUrl,
  getSavedCustomHost,
  setSavedCustomHost,
  shouldAttemptLanFetch,
} from './services/api';
import type { NavTab, ServerStatus, Track } from './types/music';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('library');
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'liked'>('all');
  const [libraryTracks, setLibraryTracks] = useState<Track[]>(INITIAL_CATALOG);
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

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const isOnline = useOnlineStatus();

  const player = useAudioPlayer(INITIAL_CATALOG);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2400);
  }, []);

  const syncWithServer = useCallback(async (announce = false) => {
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
      showToast('Server unreachable â€” using built-in catalog');
    }
  }, [showToast]);

  // Attempt automatic LAN server discovery on mount when on localhost/LAN or custom Server IP is configured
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

  const handleTriggerFileImport = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFilesSelected = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      if (files.length === 0) return;

      const imported: Track[] = files.map((file, i) => {
        const cleanName = file.name.replace(/\.[^/.]+$/, '');
        const blobUrl = URL.createObjectURL(file);
        return {
          id: `device-${Date.now()}-${i}`,
          title: cleanName,
          artist: 'Local Device Audio',
          album: 'Imported Files',
          duration: 180,
          coverUrl: INITIAL_CATALOG[i % INITIAL_CATALOG.length].coverUrl,
          genre: 'Local File',
          year: new Date().getFullYear(),
          bitrate: file.name.split('.').pop()?.toUpperCase() ?? 'AUDIO',
          streamUrl: blobUrl,
          source: 'device-file',
        };
      });

      setLibraryTracks((prev) => [...imported, ...prev]);
      player.playTrack(imported[0], [...imported, ...libraryTracks]);
      showToast(`Imported ${imported.length} audio ${imported.length === 1 ? 'file' : 'files'}`);
      e.target.value = '';
    },
    [libraryTracks, player, showToast]
  );

  const isCurrentLiked = player.currentTrack
    ? player.likedIds.has(player.currentTrack.id)
    : false;

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#070709] text-zinc-100 overflow-hidden">
      {/* Hidden File Input for Local Audio Import */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        multiple
        onChange={handleFilesSelected}
        className="hidden"
        aria-hidden="true"
      />

      {/* Primary Workspace Row: 220px Desktop Sidebar + Fluid Scrollable Main */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          queueCount={player.queue.length}
          likedCount={player.likedIds.size}
          libraryFilter={libraryFilter}
          onSelectLibraryFilter={setLibraryFilter}
          serverStatus={serverStatus}
          onOpenServerSettings={() => setServerModalOpen(true)}
          onImportFiles={handleTriggerFileImport}
        />

        <main className="flex-1 min-w-0 h-full overflow-y-auto pulse-scroll">
          {/* Mobile Header (scrolls with content to keep mobile sticky surface strictly under 15%) */}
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

          {/* Offline Notice Banner (only rendered when offline) */}
          {!isOnline && (
            <div className="mx-4 md:mx-8 mt-2 md:mt-6 rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 flex items-center gap-2.5 text-xs text-amber-200">
              <WifiOff className="w-4 h-4 shrink-0 text-amber-400" />
              <span>Offline mode â€” local catalog and cached playback remain available.</span>
            </div>
          )}

          {/* Active Tab Content */}
          <div className="max-w-6xl mx-auto px-4 md:px-8 pt-2 md:pt-8 pb-[144px] md:pb-10">
            {activeTab === 'library' && (
              <LibraryView
                tracks={libraryTracks}
                filter={libraryFilter}
                onChangeFilter={setLibraryFilter}
                currentTrackId={player.currentTrack?.id ?? null}
                isPlaying={player.isPlaying}
                isBuffering={player.isBuffering}
                likedIds={player.likedIds}
                onPlayTrack={player.playTrack}
                onPlayShuffleAll={handleShuffleAll}
                onToggleLike={player.toggleLike}
                onAddToQueue={handleAddToQueue}
                onImportFiles={handleTriggerFileImport}
              />
            )}

            {activeTab === 'search' && (
              <SearchView
                allTracks={libraryTracks}
                currentTrackId={player.currentTrack?.id ?? null}
                isPlaying={player.isPlaying}
                isBuffering={player.isBuffering}
                likedIds={player.likedIds}
                onPlayTrack={player.playTrack}
                onToggleLike={player.toggleLike}
                onAddToQueue={handleAddToQueue}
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

      {/* Desktop Bottom Player Bar (>= 768px) */}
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

      {/* Mobile Compact Mini-Player + Glassy Bottom Navigation (< 768px) */}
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

      {/* GPU-Composited Full-Screen Now Playing Sheet */}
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

      {/* LAN Server IP Settings Modal */}
      <ServerSettingsModal
        open={serverModalOpen}
        onClose={() => setServerModalOpen(false)}
        serverStatus={serverStatus}
        onSaveHost={handleSaveHost}
        onResetAuto={handleResetAutoHost}
        onRetryConnection={() => syncWithServer(true)}
      />

      {/* Subtle Non-Blocking Action Toast */}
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
