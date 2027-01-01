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
 * Only active when running against local Desktop Sonix.exe (127.0.0.1:8765 / localhost:8765).
 * Cloud PWA / mobile builds skip this completely.
 */
export function isLocalDesktopBackend(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return (host === '127.0.0.1' || host === 'localhost') && window.location.port === '8765';
}

export function reportDiscordRpc(
  track: Track | null,
  position: number,
  duration: number,
  isPlaying: boolean,
  force = false
): void {
  if (!isLocalDesktopBackend() || !track) return;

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
