import { Capacitor } from '@capacitor/core';
import { DiscordRpcPlugin } from 'capacitor-discord-rpc';
import type { Track } from '../types/music';

interface DiscordRpcPayload {
  title: string;
  artist: string;
  album: string;
  thumbnail: string;
  duration: number;
  position: number;
  is_playing: boolean;
}

let lastSentKey = '';
let lastSentAt = 0;

/**
 * Desktop Sonix.exe runs on local 127.0.0.1:8765 / localhost:8765.
 */
export function isLocalDesktopBackend(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return (host === '127.0.0.1' || host === 'localhost') && window.location.port === '8765';
}

/**
 * Native Capacitor Android APK uses DiscordRpcPlugin (Discord Social SDK 1.11+ direct RPC).
 */
export function isCapacitorAndroid(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function clearDiscordRpc(): void {
  if (isCapacitorAndroid()) {
    lastSentKey = 'cleared';
    lastSentAt = Date.now();
    DiscordRpcPlugin.clearPresence().catch(() => {});
  }
}

export function reportDiscordRpc(
  track: Track | null,
  position: number,
  duration: number,
  isPlaying: boolean,
  force = false
): void {
  const isDesktop = isLocalDesktopBackend();
  const isAndroid = !isDesktop && isCapacitorAndroid();

  // iOS & Web PWA: no-op cleanly
  if (!isDesktop && !isAndroid) return;

  if (!track) {
    if (isAndroid) clearDiscordRpc();
    return;
  }

  const safeThumb =
    track.coverUrl && /^https?:\/\//i.test(track.coverUrl) ? track.coverUrl : '';
  const safeDur = Number.isFinite(duration) && duration > 0 ? duration : track.duration || 0;
  const safePos = Number.isFinite(position) && position >= 0 ? position : 0;

  const key = `${track.id}|${isPlaying ? 1 : 0}|${Math.round(safeDur)}`;
  const now = Date.now();
  if (!force && key === lastSentKey && now - lastSentAt < 2000) {
    return;
  }
  lastSentKey = key;
  lastSentAt = now;

  if (isAndroid) {
    try {
      if (isPlaying) {
        DiscordRpcPlugin.updatePresence({
          title: track.title || 'Unknown Track',
          artist: track.artist || 'Unknown Artist',
          thumbnail: safeThumb,
          duration: safeDur,
          position: safePos,
          isPlaying: true,
        }).catch(() => {});
      } else {
        DiscordRpcPlugin.clearPresence().catch(() => {});
      }
    } catch {
      // Silently ignore if native bridge is unavailable
    }
    return;
  }

  // Desktop Sonix.exe (127.0.0.1:8765) -> FastAPI /api/discord-rpc (pypresence)
  const body: DiscordRpcPayload = {
    title: track.title || 'Unknown Track',
    artist: track.artist || 'Unknown Artist',
    album: track.album || 'Sonix Music Player',
    thumbnail: safeThumb,
    duration: safeDur,
    position: safePos,
    is_playing: isPlaying,
  };

  try {
    fetch(`${window.location.origin}/api/discord-rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Never interrupt playback for optional Discord RPC
  }
}
