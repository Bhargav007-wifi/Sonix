import { INITIAL_CATALOG } from '../data/catalog';
import type { Track } from '../types/music';

const STORAGE_KEY_SERVER_HOST = 'pulse_server_host';
const DEFAULT_API_PORT = 8765;

/**
 * Normalizes a user-provided host/IP or URL into a clean base URL.
 * Accepts formats such as:
 * - "192.168.1.42" -> "http://192.168.1.42:8765"
 * - "192.168.1.42:9000" -> "http://192.168.1.42:9000"
 * - "http://192.168.1.42:8765/" -> "http://192.168.1.42:8765"
 * - "https://music.home.arpa" -> "https://music.home.arpa"
 */
export function normalizeServerUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return getAutoApiBaseUrl();
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  // If host already includes a port (e.g., 192.168.1.5:8765 or [::1]:8765)
  if (/:(\d+)$/.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `http://${trimmed}:${DEFAULT_API_PORT}`;
}

/**
 * Automatically resolves the Sonix backend URL from window.location.hostname on port 8765.
 * Works identically on desktop (localhost:8765) and mobile over LAN (e.g. 192.168.x.x:8765).
 */
export function getAutoApiBaseUrl(): string {
  if (typeof window === 'undefined') {
    return `http://localhost:${DEFAULT_API_PORT}`;
  }
  if ((window as any).__sonixMobileBridge && typeof (window as any).__sonixGetServer === 'function') {
    return (window as any).__sonixGetServer();
  }
  const hostname = window.location.hostname || 'localhost';
  return `http://${hostname}:${DEFAULT_API_PORT}`;
}

export function getSavedCustomHost(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(STORAGE_KEY_SERVER_HOST) ?? '';
  } catch {
    return '';
  }
}

export function setSavedCustomHost(host: string): string {
  const cleaned = host.trim();
  if (typeof window !== 'undefined') {
    try {
      if (!cleaned) {
        window.localStorage.removeItem(STORAGE_KEY_SERVER_HOST);
      } else {
        window.localStorage.setItem(STORAGE_KEY_SERVER_HOST, cleaned);
      }
    } catch {
      // Ignore storage quota errors in private browsing
    }
  }
  return getApiBaseUrl();
}

export function getApiBaseUrl(): string {
  const custom = getSavedCustomHost();
  return custom ? normalizeServerUrl(custom) : getAutoApiBaseUrl();
}

export function isLocalOrLanHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1') {
    return true;
  }
  if (h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home')) {
    return true;
  }
  // Private IPv4 LAN ranges: 10.x.x.x, 192.168.x.x, 172.16.x.x - 172.31.x.x
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  return false;
}

/**
 * Returns true when automatic requests to the port 8765 server make sense:
 * either running on desktop localhost / mobile LAN IP, or the user explicitly saved a custom Server IP.
 */
export function shouldAttemptLanFetch(): boolean {
  if (getSavedCustomHost()) return true;
  if (typeof window === 'undefined') return false;
  if ((window as any).__sonixMobileBridge) return true;
  return isLocalOrLanHost(window.location.hostname || '');
}

interface RawRemoteTrack {
  id?: string | number;
  title?: string;
  name?: string;
  artist?: string;
  album?: string;
  duration?: number;
  cover?: string;
  coverUrl?: string;
  artwork?: string;
  thumbnail?: string;
  genre?: string;
  year?: number;
  bitrate?: string;
  streamUrl?: string;
  url?: string;
}

function resolveRemoteUrl(baseUrl: string, maybeRelative?: string): string {
  if (!maybeRelative) return INITIAL_CATALOG[0].coverUrl;
  if (/^(https?:|blob:|data:|\/src\/)/i.test(maybeRelative) || maybeRelative.includes('/src/assets/')) {
    return maybeRelative;
  }
  return `${baseUrl}${maybeRelative.startsWith('/') ? '' : '/'}${maybeRelative}`;
}

function buildStreamPath(id: string, title?: string, artist?: string, duration?: number): string {
  const params = new URLSearchParams();
  if (title) params.set('title', title);
  if (artist) params.set('artist', artist);
  if (typeof duration === 'number' && duration > 0) params.set('duration', String(Math.round(duration)));
  const qs = params.toString();
  return `/api/stream/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`;
}

function appendTrackMetaToUrl(url: string, title?: string, artist?: string, duration?: number): string {
  if (!url || !/\/(?:api\/)?(?:stream|audio)\//i.test(url)) return url;
  try {
    const isAbs = /^https?:\/\//i.test(url);
    const parsed = new URL(url, isAbs ? undefined : 'http://sonix.local');
    if (title && !parsed.searchParams.has('title')) parsed.searchParams.set('title', title);
    if (artist && !parsed.searchParams.has('artist')) parsed.searchParams.set('artist', artist);
    if (typeof duration === 'number' && duration > 0 && !parsed.searchParams.has('duration')) {
      parsed.searchParams.set('duration', String(Math.round(duration)));
    }
    return isAbs ? parsed.toString() : `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

function normalizeRemoteTrack(raw: RawRemoteTrack, baseUrl: string, idx: number): Track {
  const id = String(raw.id ?? `remote-${idx}-${Date.now()}`);
  const title = raw.title ?? raw.name ?? 'Untitled Track';
  const artist = raw.artist ?? 'Unknown Artist';
  const duration = typeof raw.duration === 'number' && raw.duration > 0 ? raw.duration : 210;
  const coverSource = raw.coverUrl ?? raw.cover ?? raw.artwork ?? raw.thumbnail;
  const rawStream = raw.streamUrl ?? raw.url ?? buildStreamPath(id, title, artist, duration);
  const streamSource = appendTrackMetaToUrl(rawStream, title, artist, duration);

  return {
    id,
    title,
    artist,
    album: raw.album ?? 'LAN Library',
    duration,
    coverUrl: coverSource
      ? resolveRemoteUrl(baseUrl, coverSource)
      : INITIAL_CATALOG[idx % INITIAL_CATALOG.length].coverUrl,
    genre: raw.genre ?? 'Audio',
    year: raw.year ?? 2026,
    bitrate: raw.bitrate ?? 'LAN Stream',
    streamUrl: resolveRemoteUrl(baseUrl, streamSource),
    source: 'lan-server',
  };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 2200,
  externalSignal?: AbortSignal
): Promise<T> {
  if (externalSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`Server responded with ${response.status}`);
    }
    return (await response.json()) as T;
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function checkServerHealth(): Promise<{
  connected: boolean;
  latencyMs: number | null;
  error: string | null;
  baseUrl: string;
}> {
  const baseUrl = getApiBaseUrl();
  const start = performance.now();
  for (const path of ['/api/health', '/health', '/api/library']) {
    try {
      await fetchJsonWithTimeout<unknown>(`${baseUrl}${path}`, 1800);
      return {
        connected: true,
        latencyMs: Math.max(1, Math.round(performance.now() - start)),
        error: null,
        baseUrl,
      };
    } catch {
      // Try next common endpoint
    }
  }
  return {
    connected: false,
    latencyMs: null,
    error: `No Sonix server reachable at ${baseUrl}. Using built-in Hi-Fi catalog.`,
    baseUrl,
  };
}

export async function fetchLibraryTracks(): Promise<{ tracks: Track[]; fromServer: boolean }> {
  const baseUrl = getApiBaseUrl();
  for (const endpoint of ['/api/library', '/library', '/api/tracks']) {
    try {
      const data = await fetchJsonWithTimeout<RawRemoteTrack[] | { tracks?: RawRemoteTrack[]; items?: RawRemoteTrack[] }>(
        `${baseUrl}${endpoint}`,
        2200
      );
      const list = Array.isArray(data) ? data : data.tracks ?? data.items ?? [];
      if (list.length > 0) {
        return {
          tracks: list.map((item, idx) => normalizeRemoteTrack(item, baseUrl, idx)),
          fromServer: true,
        };
      }
    } catch {
      // Continue trying fallback endpoints
    }
  }
  return { tracks: INITIAL_CATALOG, fromServer: false };
}

export async function searchTracksApi(
  query: string,
  localTracks: Track[],
  signal?: AbortSignal
): Promise<{ tracks: Track[]; fromServer: boolean }> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { tracks: localTracks, fromServer: false };
  }
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (shouldAttemptLanFetch()) {
    const baseUrl = getApiBaseUrl();
    for (const endpoint of [
      `/api/search?q=${encodeURIComponent(trimmed)}`,
      `/search?q=${encodeURIComponent(trimmed)}`,
    ]) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      try {
        const data = await fetchJsonWithTimeout<
          RawRemoteTrack[] | { results?: RawRemoteTrack[]; tracks?: RawRemoteTrack[] }
        >(`${baseUrl}${endpoint}`, 15000, signal);
        const list = Array.isArray(data) ? data : data.results ?? data.tracks ?? [];
        if (list.length > 0) {
          return {
            tracks: list.map((item, idx) => normalizeRemoteTrack(item, baseUrl, idx)),
            fromServer: true,
          };
        }
        // Valid 200 response with 0 results — no need to retry alternate alias
        break;
      } catch (err) {
        if (signal?.aborted) {
          throw err;
        }
        // Do not wait another 15s on fallback endpoint if the first timed out
        if (err instanceof DOMException && err.name === 'AbortError') {
          break;
        }
        // Try alternate endpoint or fall back to local search
      }
    }
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const lower = trimmed.toLowerCase();
  const matched = localTracks.filter(
    (t) =>
      t.title.toLowerCase().includes(lower) ||
      t.artist.toLowerCase().includes(lower) ||
      t.album.toLowerCase().includes(lower) ||
      t.genre.toLowerCase().includes(lower)
  );
  return { tracks: matched, fromServer: false };
}

export function getStreamUrl(track: Track): string {
  if (track.streamUrl) {
    return appendTrackMetaToUrl(track.streamUrl, track.title, track.artist, track.duration);
  }
  return `${getApiBaseUrl()}${buildStreamPath(track.id, track.title, track.artist, track.duration)}`;
}

export interface ResolvedUrlResult {
  id: string;
  title: string;
  artist: string;
  thumbnail: string;
  duration: number;
  source_url: string;
  stream_url: string;
  kind: 'youtube' | 'soundcloud' | 'direct';
}

export async function resolveTrackUrlApi(
  url: string,
  title?: string,
  artist?: string
): Promise<ResolvedUrlResult> {
  const baseUrl = getApiBaseUrl();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(`${baseUrl}/api/resolve-url`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        url: url.trim(),
        title: title?.trim() || undefined,
        artist: artist?.trim() || undefined,
      }),
    });

    const text = await response.text();
    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      throw new Error(parsed?.detail || `Could not resolve link (HTTP ${response.status})`);
    }

    const data = parsed as ResolvedUrlResult;
    return {
      ...data,
      stream_url: resolveRemoteUrl(baseUrl, data.stream_url),
    };
  } finally {
    window.clearTimeout(timer);
  }
}
