import { INITIAL_CATALOG } from '../data/catalog';
import type { Track } from '../types/music';

const DB_NAME = 'sonix_custom_tracks';
const DB_VERSION = 1;
const STORE_NAME = 'tracks';

export interface StoredCustomTrack {
  id: string;
  kind: 'local-file' | 'remote-link';
  title: string;
  artist: string;
  album: string;
  duration: number;
  genre: string;
  year: number;
  bitrate: string;
  audioBlob?: Blob;
  coverBlob?: Blob | null;
  coverUrl?: string;
  streamUrl?: string;
  sourceUrl?: string;
  createdAt: number;
}

const activeObjectUrls = new Map<string, string[]>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export function revokeTrackObjectUrls(trackId: string): void {
  const urls = activeObjectUrls.get(trackId);
  if (urls) {
    urls.forEach((u) => {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // Ignore revoke errors
      }
    });
    activeObjectUrls.delete(trackId);
  }
}

export function revokeAllCustomTrackUrls(): void {
  for (const id of Array.from(activeObjectUrls.keys())) {
    revokeTrackObjectUrls(id);
  }
}

function hydrateRecord(record: StoredCustomTrack, fallbackIdx = 0): Track {
  revokeTrackObjectUrls(record.id);
  const createdUrls: string[] = [];

  let streamUrl = record.streamUrl || '';
  if (record.kind === 'local-file' && record.audioBlob) {
    streamUrl = URL.createObjectURL(record.audioBlob);
    createdUrls.push(streamUrl);
  }

  let coverUrl = record.coverUrl || INITIAL_CATALOG[fallbackIdx % INITIAL_CATALOG.length].coverUrl;
  if (record.coverBlob) {
    coverUrl = URL.createObjectURL(record.coverBlob);
    createdUrls.push(coverUrl);
  }

  if (createdUrls.length > 0) {
    activeObjectUrls.set(record.id, createdUrls);
  }

  return {
    id: record.id,
    title: record.title,
    artist: record.artist,
    album: record.album || (record.kind === 'local-file' ? 'My Uploads' : 'Added Link'),
    duration: record.duration > 0 ? record.duration : 180,
    coverUrl,
    genre: record.genre || (record.kind === 'local-file' ? 'Local File' : 'Custom Link'),
    year: record.year || new Date().getFullYear(),
    bitrate: record.bitrate || (record.kind === 'local-file' ? 'OFFLINE' : 'STREAM'),
    streamUrl,
    source: record.kind === 'local-file' ? 'device-file' : 'lan-server',
  };
}

export async function loadCustomTracks(): Promise<Track[]> {
  try {
    const db = await openDb();
    const records = await new Promise<StoredCustomTrack[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredCustomTrack[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    records.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return records.map((rec, idx) => hydrateRecord(rec, idx));
  } catch {
    return [];
  }
}

export async function saveLocalCustomTrack(input: {
  file: File;
  title: string;
  artist: string;
  coverFile?: File | null;
  duration: number;
}): Promise<Track> {
  const ext = input.file.name.split('.').pop()?.toUpperCase() || 'AUDIO';
  const record: StoredCustomTrack = {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind: 'local-file',
    title: input.title.trim() || 'Untitled Track',
    artist: input.artist.trim() || 'Local Audio',
    album: 'My Uploads',
    duration: input.duration > 0 ? input.duration : 180,
    genre: 'Local File',
    year: new Date().getFullYear(),
    bitrate: `${ext} · Offline`,
    audioBlob: input.file,
    coverBlob: input.coverFile || null,
    createdAt: Date.now(),
  };

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();

  return hydrateRecord(record, 0);
}

export async function saveLinkCustomTrack(input: {
  id: string;
  title: string;
  artist: string;
  duration: number;
  coverUrl?: string;
  streamUrl: string;
  sourceUrl: string;
  bitrate?: string;
}): Promise<Track> {
  const record: StoredCustomTrack = {
    id: input.id,
    kind: 'remote-link',
    title: input.title.trim() || 'Custom Track',
    artist: input.artist.trim() || 'Custom Link',
    album: 'Added Link',
    duration: input.duration > 0 ? input.duration : 180,
    genre: 'Custom Link',
    year: new Date().getFullYear(),
    bitrate: input.bitrate || 'LINK',
    coverUrl: input.coverUrl || '',
    streamUrl: input.streamUrl,
    sourceUrl: input.sourceUrl,
    createdAt: Date.now(),
  };

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();

  return hydrateRecord(record, 0);
}

export async function deleteCustomTrack(trackId: string): Promise<void> {
  revokeTrackObjectUrls(trackId);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(trackId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage errors on delete
  }
}
