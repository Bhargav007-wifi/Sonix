export interface DiscordPresenceOptions {
  title: string;
  artist: string;
  thumbnail?: string;
  duration?: number;
  position?: number;
  isPlaying: boolean;
}

export interface DiscordRpcResult {
  ok: boolean;
  active: boolean;
}

export interface DiscordRpcPluginInterface {
  updatePresence(options: DiscordPresenceOptions): Promise<DiscordRpcResult>;
  clearPresence(): Promise<DiscordRpcResult>;
}

export declare const DiscordRpcPlugin: DiscordRpcPluginInterface;
