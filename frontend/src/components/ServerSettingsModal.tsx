import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, Server, X } from 'lucide-react';
import { getAutoApiBaseUrl, getSavedCustomHost } from '../services/api';
import type { ServerStatus } from '../types/music';

interface ServerSettingsModalProps {
  open: boolean;
  onClose: () => void;
  serverStatus: ServerStatus;
  onSaveHost: (host: string) => Promise<void>;
  onResetAuto: () => Promise<void>;
  onRetryConnection: () => Promise<void>;
}

export const ServerSettingsModal: React.FC<ServerSettingsModalProps> = ({
  open,
  onClose,
  serverStatus,
  onSaveHost,
  onResetAuto,
  onRetryConnection,
}) => {
  const [hostInput, setHostInput] = useState(getSavedCustomHost());
  const autoUrl = getAutoApiBaseUrl();

  useEffect(() => {
    if (open) {
      setHostInput(getSavedCustomHost());
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveHost(hostInput);
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end md:items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="LAN Server Settings"
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#101015] border border-white/[0.1] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Server className="w-5 h-5 text-rose-400" />
            <h2 className="text-lg font-semibold text-white">Server Connection</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-zinc-400 hover-text-bright cursor-pointer"
            aria-label="Close server settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
          Sonix automatically targets <span className="font-mono text-zinc-200">{autoUrl}</span> using your current hostname on port 8765. Override below to connect from a phone on your LAN.
        </p>

        {/* Active endpoint summary */}
        <div className="mt-4 rounded-xl bg-white/[0.03] border border-white/[0.07] p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
            <span>Active API Endpoint</span>
            <span className={serverStatus.connected ? 'text-emerald-400 font-medium' : 'text-zinc-400'}>
              {serverStatus.checking
                ? 'Checking...'
                : serverStatus.connected
                  ? `Connected Â· ${serverStatus.latencyMs}ms`
                  : 'Built-in Hi-Fi Catalog'}
            </span>
          </div>
          <div className="mt-1.5 font-mono text-sm text-zinc-100 truncate tabular-nums">
            {serverStatus.baseUrl}
          </div>
          {!serverStatus.connected && !serverStatus.checking && (
            <p className="mt-1.5 text-xs text-zinc-500">
              Start your local Sonix server on port 8765 or enjoy instant playback from the built-in catalog.
            </p>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label htmlFor="pulse-server-ip" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Custom Server IP or Host (optional)
            </label>
            <input
              id="pulse-server-ip"
              type="text"
              value={hostInput}
              onChange={(e) => setHostInput(e.target.value)}
              placeholder="e.g. 192.168.1.42 or 192.168.1.42:8765"
              autoComplete="off"
              spellCheck={false}
              className="w-full min-h-[44px] rounded-xl bg-[#070709] border border-white/[0.12] px-3.5 text-sm font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-rose-500/70 transition-colors"
            />
          </div>

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="submit"
              disabled={serverStatus.checking}
              className="flex-1 min-h-[44px] rounded-xl bg-rose-500 text-white text-sm font-semibold active:scale-[0.98] transition-transform disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {serverStatus.checking ? 'Connecting...' : 'Save & Connect'}
            </button>
            <button
              type="button"
              onClick={onRetryConnection}
              disabled={serverStatus.checking}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-white/[0.06] border border-white/[0.08] text-zinc-200 hover-surface-strong active:scale-[0.97] transition-all cursor-pointer"
              aria-label="Test server connection"
              title="Test connection"
            >
              <RefreshCw className={`w-4 h-4 ${serverStatus.checking ? 'animate-spin' : ''}`} />
            </button>
            {serverStatus.isCustom && (
              <button
                type="button"
                onClick={async () => {
                  setHostInput('');
                  await onResetAuto();
                }}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-white/[0.06] border border-white/[0.08] text-zinc-200 hover-surface-strong active:scale-[0.97] transition-all cursor-pointer"
                aria-label="Reset to automatic hostname"
                title="Reset to Auto"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
