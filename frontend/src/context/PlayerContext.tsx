import React, { createContext, useContext } from 'react';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import type { Track } from '../types/music';

export type PlayerController = ReturnType<typeof useAudioPlayer>;

const PlayerContext = createContext<PlayerController | null>(null);

export const PlayerProvider: React.FC<{
  initialTracks: Track[];
  children: React.ReactNode;
}> = ({ initialTracks, children }) => {
  const player = useAudioPlayer(initialTracks);
  return <PlayerContext.Provider value={player}>{children}</PlayerContext.Provider>;
};

export function usePlayer(): PlayerController {
  const ctx = useContext(PlayerContext);
  if (!ctx) {
    throw new Error('usePlayer must be used inside <PlayerProvider>');
  }
  return ctx;
}
