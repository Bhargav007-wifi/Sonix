export type NavTab = 'search' | 'library' | 'queue' | 'playlist' | 'playlists';

export interface Playlist {
  id: string;
  name: string;
  tracks: Track[];
  createdAt: string;
}

export type RepeatMode = 'off' | 'all' | 'one';

export interface SynthRecipe {
  bpm: number;
  rootMidi: number;
  chordIntervals: number[][];
  wave: 'sine' | 'triangle' | 'warm';
  brightness: number;
  pulseDepth: number;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // seconds
  coverUrl: string;
  genre: string;
  year: number;
  bitrate?: string;
  streamUrl?: string; // populated for LAN server streams or imported local audio
  source: 'local-catalog' | 'lan-server' | 'device-file';
  synth?: SynthRecipe;
}

export interface ServerStatus {
  baseUrl: string;
  isCustom: boolean;
  connected: boolean;
  checking: boolean;
  latencyMs: number | null;
  error: string | null;
}
