import { registerPlugin } from '@capacitor/core';

export const DiscordRpcPlugin = registerPlugin('DiscordRpcPlugin', {
  web: () => ({
    async updatePresence() {
      return { ok: true, active: false };
    },
    async clearPresence() {
      return { ok: true, active: false };
    },
  }),
});
