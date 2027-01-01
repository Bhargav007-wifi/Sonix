import { useCallback, useEffect, useRef, useState } from 'react';
import { reportDiscordRpc } from '../services/discordRpc';
import { getPlayableAudioSrc } from '../services/synthAudio';
import type { RepeatMode, Track } from '../types/music';
import { getAbsoluteUrl } from '../utils/format';

const LIKED_STORAGE_KEY = 'pulse_liked_tracks';
const VOLUME_STORAGE_KEY = 'pulse_volume';

function loadLikedIds(): Set<string> {
  if (typeof window === 'undefined') return new Set(['pulse-01', 'pulse-03', 'pulse-05']);
  try {
    const raw = window.localStorage.getItem(LIKED_STORAGE_KEY);
    if (!raw) return new Set(['pulse-01', 'pulse-03', 'pulse-05']);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set(['pulse-01', 'pulse-03', 'pulse-05']);
  }
}

function loadVolume(): number {
  if (typeof window === 'undefined') return 0.82;
  try {
    const raw = window.localStorage.getItem(VOLUME_STORAGE_KEY);
    const num = raw ? Number(raw) : 0.82;
    return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 0.82;
  } catch {
    return 0.82;
  }
}

export function useAudioPlayer(initialTracks: Track[]) {
  const [queue, setQueue] = useState<Track[]>(initialTracks);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isBuffering, setIsBuffering] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(initialTracks[0]?.duration ?? 214);
  const [shuffle, setShuffle] = useState<boolean>(false);
  const [repeat, setRepeat] = useState<RepeatMode>('all');
  const [volume, setVolumeState] = useState<number>(loadVolume);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [likedIds, setLikedIds] = useState<Set<string>>(loadLikedIds);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentTrack = queue[currentIndex] ?? null;

  // Refs for lock-free 60fps progress & Media Session handler access
  const isPlayingRef = useRef(isPlaying);
  const currentTrackRef = useRef<Track | null>(currentTrack);
  const durationRef = useRef(duration);
  const currentTimeRef = useRef(currentTime);
  const repeatRef = useRef(repeat);
  const shuffleRef = useRef(shuffle);
  const queueRef = useRef(queue);
  const currentIndexRef = useRef(currentIndex);

  // For looped synthesized catalog tracks, track wall-clock anchor while playing
  const synthBaseTimeRef = useRef<number>(0);
  const synthPlayStartedAtRef = useRef<number>(0);
  const isLoadedTrackIdRef = useRef<string | null>(null);
  const retryCountRef = useRef<number>(0);
  const retryTimerRef = useRef<number | null>(null);
  const desiredPlayRef = useRef<boolean>(false);

  isPlayingRef.current = isPlaying;
  currentTrackRef.current = currentTrack;
  durationRef.current = duration;
  currentTimeRef.current = currentTime;
  repeatRef.current = repeat;
  shuffleRef.current = shuffle;
  queueRef.current = queue;
  currentIndexRef.current = currentIndex;

  // Initialize persistent HTML5 <audio> element once
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.crossOrigin = 'anonymous';
    audio.setAttribute('playsinline', 'true');
    audio.setAttribute('webkit-playsinline', 'true');
    (audio as any).__sonixManagedRetry = true;
    audio.volume = isMuted ? 0 : volume;
    audioRef.current = audio;

    return () => {
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audioRef.current = null;
    };
  }, []);

  // Sync volume & mute
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : volume;
    }
    try {
      window.localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
    } catch {
      // Ignore storage errors
    }
  }, [volume, isMuted]);

  const setVolume = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    setVolumeState(clamped);
    if (clamped > 0) setIsMuted(false);
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => !prev);
  }, []);

  const updateMediaSessionPosition = useCallback((pos: number, dur: number) => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!Number.isFinite(dur) || dur <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: 1,
        position: Math.max(0, Math.min(dur, pos)),
      });
    } catch {
      // Some browsers throw if metadata isn't ready yet
    }
  }, []);

  const loadAndMaybePlay = useCallback(
    (track: Track, autoPlay: boolean) => {
      const audio = audioRef.current;
      if (!audio) return;

      const isSynth = track.source === 'local-catalog' && !track.streamUrl;
      const src = getPlayableAudioSrc(track);

      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      retryCountRef.current = 0;
      desiredPlayRef.current = autoPlay;

      if (isLoadedTrackIdRef.current !== track.id || audio.src !== src) {
        audio.pause();
        audio.src = src;
        audio.loop = isSynth;
        audio.currentTime = 0;
        isLoadedTrackIdRef.current = track.id;
      }

      synthBaseTimeRef.current = 0;
      synthPlayStartedAtRef.current = performance.now();
      setCurrentTime(0);
      setDuration(track.duration);
      durationRef.current = track.duration;
      currentTimeRef.current = 0;

      if (autoPlay) {
        if (!isSynth) {
          setIsBuffering(true);
        }
        // Call play() synchronously inside the tap gesture so iOS Safari allows audio playback
        audio
          .play()
          .then(() => {
            synthPlayStartedAtRef.current = performance.now();
            setIsPlaying(true);
            updateMediaSessionPosition(0, track.duration);
          })
          .catch(() => {
            // Leave buffering intact if an automatic retry is already scheduled
            if (!retryTimerRef.current) {
              setIsPlaying(false);
              setIsBuffering(false);
            }
          });
      } else {
        audio.pause();
        setIsPlaying(false);
        setIsBuffering(false);
      }
    },
    [updateMediaSessionPosition]
  );

  // Advance to next track
  const playNext = useCallback(
    (fromAutoEnd = false) => {
      const list = queueRef.current;
      if (list.length === 0) return;

      const curIdx = currentIndexRef.current;
      const mode = repeatRef.current;

      if (fromAutoEnd && mode === 'one') {
        const track = list[curIdx];
        if (track) loadAndMaybePlay(track, true);
        return;
      }

      let nextIdx = curIdx + 1;
      if (shuffleRef.current && list.length > 1) {
        do {
          nextIdx = Math.floor(Math.random() * list.length);
        } while (nextIdx === curIdx);
      } else if (nextIdx >= list.length) {
        if (mode === 'all' || !fromAutoEnd) {
          nextIdx = 0;
        } else {
          // Stop cleanly at end of queue when repeat is off
          const audio = audioRef.current;
          if (audio) audio.pause();
          setIsPlaying(false);
          setCurrentTime(durationRef.current);
          return;
        }
      }

      setCurrentIndex(nextIdx);
      loadAndMaybePlay(list[nextIdx], true);
    },
    [loadAndMaybePlay]
  );

  const playPrev = useCallback(() => {
    const list = queueRef.current;
    if (list.length === 0) return;

    // If more than 3 seconds into a track, restart it first
    if (currentTimeRef.current > 3) {
      const track = list[currentIndexRef.current];
      if (track) {
        const isSynth = track.source === 'local-catalog' && !track.streamUrl;
        if (audioRef.current) {
          audioRef.current.currentTime = 0;
        }
        if (isSynth) {
          synthBaseTimeRef.current = 0;
          synthPlayStartedAtRef.current = performance.now();
        }
        setCurrentTime(0);
        currentTimeRef.current = 0;
        updateMediaSessionPosition(0, durationRef.current);
        reportDiscordRpc(track, 0, durationRef.current, isPlayingRef.current, true);
      }
      return;
    }

    const curIdx = currentIndexRef.current;
    const prevIdx = curIdx - 1 < 0 ? list.length - 1 : curIdx - 1;
    setCurrentIndex(prevIdx);
    loadAndMaybePlay(list[prevIdx], true);
  }, [loadAndMaybePlay, updateMediaSessionPosition]);

  const seek = useCallback(
    (seconds: number) => {
      const dur = durationRef.current;
      const clamped = Math.max(0, Math.min(dur, seconds));
      const track = currentTrackRef.current;
      const audio = audioRef.current;

      if (track && audio) {
        const isSynth = track.source === 'local-catalog' && !track.streamUrl;
        if (isSynth) {
          synthBaseTimeRef.current = clamped;
          synthPlayStartedAtRef.current = performance.now();
          if (audio.duration && Number.isFinite(audio.duration) && audio.duration > 0) {
            audio.currentTime = clamped % audio.duration;
          }
        } else {
          audio.currentTime = clamped;
        }
      }

      setCurrentTime(clamped);
      currentTimeRef.current = clamped;
      updateMediaSessionPosition(clamped, dur);
      reportDiscordRpc(track, clamped, dur, isPlayingRef.current, true);
    },
    [updateMediaSessionPosition]
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    const track = currentTrackRef.current;
    if (!audio || !track) return;

    const isSynth = track.source === 'local-catalog' && !track.streamUrl;

    if (isPlayingRef.current || retryTimerRef.current) {
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      desiredPlayRef.current = false;
      if (isSynth) {
        const elapsed = (performance.now() - synthPlayStartedAtRef.current) / 1000;
        synthBaseTimeRef.current = Math.min(durationRef.current, synthBaseTimeRef.current + elapsed);
        setCurrentTime(synthBaseTimeRef.current);
        currentTimeRef.current = synthBaseTimeRef.current;
      }
      audio.pause();
      setIsPlaying(false);
      setIsBuffering(false);
    } else {
      desiredPlayRef.current = true;
      retryCountRef.current = 0;
      const src = getPlayableAudioSrc(track);
      const needsLoad = isLoadedTrackIdRef.current !== track.id || !audio.src;
      if (needsLoad) {
        audio.src = src;
        audio.loop = isSynth;
        isLoadedTrackIdRef.current = track.id;
      }
      if (isSynth && currentTimeRef.current >= durationRef.current - 0.25) {
        synthBaseTimeRef.current = 0;
        setCurrentTime(0);
      }
      if (!isSynth && (needsLoad || audio.readyState < 3)) {
        setIsBuffering(true);
      }
      audio
        .play()
        .then(() => {
          synthPlayStartedAtRef.current = performance.now();
          setIsPlaying(true);
          updateMediaSessionPosition(currentTimeRef.current, durationRef.current);
        })
        .catch(() => {
          if (!retryTimerRef.current) {
            setIsPlaying(false);
            setIsBuffering(false);
          }
        });
    }
  }, [updateMediaSessionPosition]);

  const playTrack = useCallback(
    (track: Track, contextList?: Track[]) => {
      if (contextList && contextList.length > 0) {
        const idx = contextList.findIndex((t) => t.id === track.id);
        const targetIndex = idx >= 0 ? idx : 0;
        setQueue(contextList);
        queueRef.current = contextList;
        setCurrentIndex(targetIndex);
        currentIndexRef.current = targetIndex;
        loadAndMaybePlay(contextList[targetIndex], true);
        return;
      }

      const existingIdx = queueRef.current.findIndex((t) => t.id === track.id);
      if (existingIdx >= 0) {
        if (existingIdx === currentIndexRef.current && isLoadedTrackIdRef.current === track.id) {
          togglePlay();
          return;
        }
        setCurrentIndex(existingIdx);
        currentIndexRef.current = existingIdx;
        loadAndMaybePlay(queueRef.current[existingIdx], true);
      } else {
        const nextQueue = [...queueRef.current, track];
        const nextIdx = nextQueue.length - 1;
        setQueue(nextQueue);
        queueRef.current = nextQueue;
        setCurrentIndex(nextIdx);
        currentIndexRef.current = nextIdx;
        loadAndMaybePlay(track, true);
      }
    },
    [loadAndMaybePlay, togglePlay]
  );

  const addToQueue = useCallback((track: Track) => {
    setQueue((prev) => {
      const next = [...prev, track];
      queueRef.current = next;
      return next;
    });
  }, []);

  const playNextInQueue = useCallback((track: Track) => {
    setQueue((prev) => {
      const insertAt = Math.min(prev.length, currentIndexRef.current + 1);
      const next = [...prev.slice(0, insertAt), track, ...prev.slice(insertAt)];
      queueRef.current = next;
      return next;
    });
  }, []);

  const removeFromQueue = useCallback((indexToRemove: number) => {
    setQueue((prev) => {
      if (prev.length <= 1 || indexToRemove < 0 || indexToRemove >= prev.length) return prev;
      const next = prev.filter((_, idx) => idx !== indexToRemove);
      queueRef.current = next;
      if (indexToRemove < currentIndexRef.current) {
        setCurrentIndex((i) => Math.max(0, i - 1));
      } else if (indexToRemove === currentIndexRef.current) {
        const clampedIdx = Math.min(next.length - 1, indexToRemove);
        setCurrentIndex(clampedIdx);
        loadAndMaybePlay(next[clampedIdx], isPlayingRef.current);
      }
      return next;
    });
  }, [loadAndMaybePlay]);

  const clearUpcomingQueue = useCallback(() => {
    setQueue((prev) => {
      const cur = prev[currentIndexRef.current];
      if (!cur) return prev;
      const next = [cur];
      queueRef.current = next;
      setCurrentIndex(0);
      currentIndexRef.current = 0;
      return next;
    });
  }, []);

  const cycleRepeat = useCallback(() => {
    setRepeat((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  }, []);

  const toggleShuffle = useCallback(() => {
    setShuffle((prev) => !prev);
  }, []);

  const toggleLike = useCallback((trackId: string) => {
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      try {
        window.localStorage.setItem(LIKED_STORAGE_KEY, JSON.stringify(Array.from(next)));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  // Native audio events (metadata duration, natural ended, external pause/play from OS lock screen)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleLoadedMetadata = () => {
      const track = currentTrackRef.current;
      if (!track) return;
      const isSynth = track.source === 'local-catalog' && !track.streamUrl;
      if (!isSynth && Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
        durationRef.current = audio.duration;
        updateMediaSessionPosition(audio.currentTime, audio.duration);
      }
    };

    const handleEnded = () => {
      const track = currentTrackRef.current;
      if (!track) return;
      const isSynth = track.source === 'local-catalog' && !track.streamUrl;
      if (!isSynth) {
        playNext(true);
      }
    };

    const handleNativePlay = () => {
      synthPlayStartedAtRef.current = performance.now();
      setIsPlaying(true);
    };

    const handleNativePause = () => {
      const track = currentTrackRef.current;
      const isSynth = track?.source === 'local-catalog' && !track.streamUrl;
      if (isSynth && isPlayingRef.current) {
        const elapsed = (performance.now() - synthPlayStartedAtRef.current) / 1000;
        synthBaseTimeRef.current = Math.min(durationRef.current, synthBaseTimeRef.current + elapsed);
      }
      setIsPlaying(false);
      setIsBuffering(false);
    };

    const handleLoadStart = () => {
      if (!audio.paused || isPlayingRef.current) {
        setIsBuffering(true);
      }
    };

    const handleWaiting = () => {
      setIsBuffering(true);
    };

    const handlePlaying = () => {
      retryCountRef.current = 0;
      setIsBuffering(false);
    };

    const handleCanPlay = () => {
      retryCountRef.current = 0;
      setIsBuffering(false);
    };

    const emitAudioError = (message: string) => {
      window.dispatchEvent(new CustomEvent('sonix:audio-error', { detail: message }));
    };

    const handleError = () => {
      const track = currentTrackRef.current;
      const isSynth = track?.source === 'local-catalog' && !track.streamUrl;

      if (!track || isSynth || !desiredPlayRef.current) {
        setIsBuffering(false);
        setIsPlaying(false);
        return;
      }

      const currentUrl = audio.currentSrc || audio.src || getPlayableAudioSrc(track);
      const trackIdAtError = track.id;

      // Probe stream endpoint to separate transient 502/503/504 cold starts from real failures
      void (async () => {
        let status = 0;
        let detail = '';
        try {
          const probe = await fetch(currentUrl, {
            method: 'GET',
            headers: { Range: 'bytes=0-1' },
          });
          status = probe.status;
          if (status >= 400) {
            const text = await probe.text();
            try {
              const parsed = JSON.parse(text);
              detail = String(parsed?.detail || '');
            } catch {
              detail = text.slice(0, 140);
            }
          }
        } catch {
          status = 503;
        }

        // Abort if user switched tracks or paused while probing
        if (currentTrackRef.current?.id !== trackIdAtError || !desiredPlayRef.current) {
          return;
        }

        const isResolverFailure =
          detail.includes('All resolvers failed') ||
          detail.includes('extract failed') ||
          detail.includes('YT_COOKIES_EXPIRED') ||
          /sign in to confirm|not a bot|please sign in/i.test(detail);

        const isTransient =
          !isResolverFailure && (status === 0 || status === 502 || status === 503 || status === 504 || status === 200 || status === 206);

        if (isTransient && retryCountRef.current < 2) {
          retryCountRef.current += 1;
          const delayMs = retryCountRef.current * 2000;
          setIsBuffering(true);
          if (status === 503 || status === 504 || status === 0) {
            emitAudioError(`Server waking up — retrying playback (${retryCountRef.current}/2)...`);
          }
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            if (currentTrackRef.current?.id !== trackIdAtError || !desiredPlayRef.current) return;
            const baseSrc = getPlayableAudioSrc(track);
            const sep = baseSrc.includes('?') ? '&' : '?';
            audio.src = `${baseSrc}${sep}_retry=${retryCountRef.current}&t=${Date.now()}`;
            audio.load();
            audio.play().catch(() => {
              setIsBuffering(false);
              setIsPlaying(false);
            });
          }, delayMs);
          return;
        }

        setIsBuffering(false);
        setIsPlaying(false);
        desiredPlayRef.current = false;

        if (isResolverFailure) {
          emitAudioError('Track unavailable across JioSaavn, SoundCloud & YouTube. Try another version.');
        } else if (detail) {
          emitAudioError(`Playback failed (${status || 'error'}): ${detail.slice(0, 110)}`);
        } else {
          const code = audio.error ? audio.error.code : '?';
          emitAudioError(`Playback failed (HTTP ${status || '?'} / media code ${code}). Tap Play to retry.`);
        }
      })();
    };

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('play', handleNativePlay);
    audio.addEventListener('pause', handleNativePause);
    audio.addEventListener('loadstart', handleLoadStart);
    audio.addEventListener('waiting', handleWaiting);
    audio.addEventListener('playing', handlePlaying);
    audio.addEventListener('canplay', handleCanPlay);
    audio.addEventListener('error', handleError);

    return () => {
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('play', handleNativePlay);
      audio.removeEventListener('pause', handleNativePause);
      audio.removeEventListener('loadstart', handleLoadStart);
      audio.removeEventListener('waiting', handleWaiting);
      audio.removeEventListener('playing', handlePlaying);
      audio.removeEventListener('canplay', handleCanPlay);
      audio.removeEventListener('error', handleError);
    };
  }, [playNext, updateMediaSessionPosition]);

  // Smooth 60 FPS progress ticker + background timer for lock-screen auto-advance
  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;

    const tick = () => {
      const track = currentTrackRef.current;
      const audio = audioRef.current;
      if (!track || !audio) return;

      const isSynth = track.source === 'local-catalog' && !track.streamUrl;
      let nextTime = 0;

      if (isSynth) {
        const elapsed = (performance.now() - synthPlayStartedAtRef.current) / 1000;
        nextTime = synthBaseTimeRef.current + elapsed;
        if (nextTime >= durationRef.current) {
          playNext(true);
          return;
        }
      } else {
        nextTime = audio.currentTime;
      }

      currentTimeRef.current = nextTime;
      setCurrentTime(nextTime);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    // Lightweight background heartbeat when tab is backgrounded / phone screen is locked
    const bgInterval = window.setInterval(() => {
      if (!isPlayingRef.current) return;
      const track = currentTrackRef.current;
      if (!track) return;
      const isSynth = track.source === 'local-catalog' && !track.streamUrl;
      if (isSynth) {
        const elapsed = (performance.now() - synthPlayStartedAtRef.current) / 1000;
        const pos = synthBaseTimeRef.current + elapsed;
        if (pos >= durationRef.current) {
          playNext(true);
        } else {
          updateMediaSessionPosition(pos, durationRef.current);
        }
      } else if (audioRef.current) {
        updateMediaSessionPosition(audioRef.current.currentTime, durationRef.current);
      }
    }, 1000);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearInterval(bgInterval);
    };
  }, [isPlaying, playNext, updateMediaSessionPosition]);

  // Media Session API integration (Lock Screen & Notification Shade Controls)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const track = currentTrack;
    if (!track) return;

    const absArt = getAbsoluteUrl(track.coverUrl);
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: [
          { src: absArt, sizes: '96x96', type: 'image/jpeg' },
          { src: absArt, sizes: '192x192', type: 'image/jpeg' },
          { src: absArt, sizes: '512x512', type: 'image/jpeg' },
        ],
      });
    } catch {
      // Ignore on environments where MediaMetadata constructor is restricted
    }

    updateMediaSessionPosition(currentTimeRef.current, durationRef.current);
  }, [currentTrack, updateMediaSessionPosition]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // Ignore
    }
  }, [isPlaying]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;

    const safeSet = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Browser does not support this specific action
      }
    };

    safeSet('play', () => {
      if (!isPlayingRef.current) togglePlay();
    });
    safeSet('pause', () => {
      if (isPlayingRef.current) togglePlay();
    });
    safeSet('previoustrack', () => playPrev());
    safeSet('nexttrack', () => playNext(false));
    safeSet('seekbackward', (details) => {
      const offset = details.seekOffset ?? 10;
      seek(currentTimeRef.current - offset);
    });
    safeSet('seekforward', (details) => {
      const offset = details.seekOffset ?? 10;
      seek(currentTimeRef.current + offset);
    });
    safeSet('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        seek(details.seekTime);
      }
    });
    safeSet('stop', () => {
      if (isPlayingRef.current) togglePlay();
      seek(0);
    });

    return () => {
      safeSet('play', null);
      safeSet('pause', null);
      safeSet('previoustrack', null);
      safeSet('nexttrack', null);
      safeSet('seekbackward', null);
      safeSet('seekforward', null);
      safeSet('seekto', null);
      safeSet('stop', null);
    };
  }, [togglePlay, playPrev, playNext, seek]);

  // Sync Spotify-style Discord Rich Presence on local Desktop Sonix.exe (track change, play/pause, duration load)
  useEffect(() => {
    if (!currentTrack) return;
    reportDiscordRpc(currentTrack, currentTimeRef.current, duration, isPlaying);
  }, [currentTrack, isPlaying, duration]);

  // Global keyboard shortcuts on desktop (single Space handler to toggle active global track)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        // Prevent focused buttons from also firing a click on Space keyup
        if (target && target.tagName === 'BUTTON') {
          target.blur();
        }
        togglePlay();
      } else if (e.code === 'ArrowRight' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        playNext(false);
      } else if (e.code === 'ArrowLeft' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        playPrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, playNext, playPrev]);

  return {
    queue,
    currentIndex,
    currentTrack,
    isPlaying,
    isBuffering,
    currentTime,
    duration,
    shuffle,
    repeat,
    volume,
    isMuted,
    likedIds,
    playTrack,
    togglePlay,
    playNext,
    playPrev,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    toggleLike,
    addToQueue,
    playNextInQueue,
    removeFromQueue,
    clearUpcomingQueue,
  };
}
