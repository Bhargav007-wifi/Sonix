import { INITIAL_CATALOG } from '../data/catalog';
import type { Playlist, Track } from '../types/music';
import { getApiBaseUrl } from './api';

const PLAYLISTS_STORAGE_KEY = 'sonix_playlists_v1';

interface LegacyTrack {
  id?: string;
  title?: string;
  artist?: string;
  album?: string;
  cover?: string;
  coverUrl?: string;
  duration?: number;
  genre?: string;
  year?: number;
  bitrate?: string;
  streamUrl?: string;
  source?: Track['source'];
}

interface RawPlaylist {
  id?: string;
  name?: string;
  tracks?: LegacyTrack[];
  createdAt?: string;
  created_at?: string;
}

function makePlaylistId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `pl_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `pl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildStreamUrlForId(id: string, title: string, artist: string, duration: number): string {
  const base = getApiBaseUrl().replace(/\/+$/, '');
  const params = new URLSearchParams();
  if (title) params.set('title', title);
  if (artist) params.set('artist', artist);
  if (duration > 0) params.set('duration', String(Math.round(duration)));
  const qs = params.toString();
  return `${base}/api/stream/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`;
}

export function normalizePlaylistTrack(raw: LegacyTrack): Track | null {
  const id = String(raw?.id || '').trim();
  if (!id) return null;

  // Match built-in catalog tracks if present
  const catalogHit = INITIAL_CATALOG.find((t) => t.id === id);
  if (catalogHit) return catalogHit;

  const title = String(raw.title || 'Untitled Track').trim();
  const artist = String(raw.artist || 'Unknown Artist').trim();
  const duration = Number(raw.duration || 0);
  const coverUrl = String(raw.coverUrl || raw.cover || INITIAL_CATALOG[0].coverUrl);
  const source: Track['source'] = raw.source || 'lan-server';
  const streamUrl =
    raw.streamUrl ||
    (source === 'lan-server' ? buildStreamUrlForId(id, title, artist, duration) : undefined);

  return {
    id,
    title,
    artist,
    album: String(raw.album || 'Sonix Playlist'),
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    coverUrl,
    genre: String(raw.genre || 'Stream'),
    year: Number(raw.year || new Date().getFullYear()),
    bitrate: raw.bitrate || '320 kbps',
    streamUrl,
    source,
  };
}

export function loadPlaylists(): Playlist[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PLAYLISTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const normalized: Playlist[] = [];
    for (const item of parsed as RawPlaylist[]) {
      if (!item || typeof item !== 'object') continue;
      const name = String(item.name || '').trim();
      if (!name) continue;
      const tracks = (Array.isArray(item.tracks) ? item.tracks : [])
        .map((t) => normalizePlaylistTrack(t))
        .filter((t): t is Track => Boolean(t));
      normalized.push({
        id: String(item.id || makePlaylistId()),
        name,
        tracks,
        createdAt: String(item.createdAt || item.created_at || new Date().toISOString()),
      });
    }
    return normalized;
  } catch {
    return [];
  }
}

export function savePlaylists(playlists: Playlist[]): void {
  if (typeof window === 'undefined') return;
  try {
    // Strip transient blob: URLs before serializing so re-hydration stays clean
    const serializable = playlists.map((pl) => ({
      id: pl.id,
      name: pl.name,
      createdAt: pl.createdAt,
      tracks: pl.tracks.map((t) => ({
        ...t,
        streamUrl: t.streamUrl && t.streamUrl.startsWith('blob:') ? undefined : t.streamUrl,
        coverUrl: t.coverUrl && t.coverUrl.startsWith('blob:') ? INITIAL_CATALOG[0].coverUrl : t.coverUrl,
      })),
    }));
    window.localStorage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // Ignore storage quota errors
  }
}

export function createPlaylistObject(name: string): Playlist {
  return {
    id: makePlaylistId(),
    name: name.trim(),
    tracks: [],
    createdAt: new Date().toISOString(),
  };
}
