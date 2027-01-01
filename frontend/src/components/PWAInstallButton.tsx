import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500/20 to-purple-500/25 border border-cyan-300/35 text-cyan-100 font-semibold transition-all hover:border-cyan-300/60 hover:from-cyan-500/30 hover:to-purple-500/35 active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer backdrop-blur-md shadow-[0_0_20px_rgba(34,211,238,0.16)] ${
          compact ? 'min-h-[38px] px-3 text-xs' : 'w-full min-h-[44px] px-3.5 py-2.5 text-sm'
        }`}
        aria-label="Install Sonix App"
      >
        <Download className="w-4 h-4 shrink-0 text-cyan-300" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-white/[0.05] border border-white/[0.09] text-zinc-200 font-medium transition-colors active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer hover-surface-strong ${
            compact ? 'min-w-[44px] px-3 text-xs' : 'w-full px-3.5 py-2.5 text-sm'
          }`}
          aria-label="Add Sonix to Home Screen"
        >
          <Download className="w-4 h-4 shrink-0 text-rose-400" />
          <span>Add to Home</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-[80] flex items-end md:items-center justify-center bg-black/75 backdrop-blur-sm p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-[#111116] border border-white/[0.1] p-6 text-left shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-white">Install Sonix on iOS</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-zinc-400 hover-text-bright cursor-pointer"
                  aria-label="Close install instructions"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
                Install Sonix on your home screen for full-screen playback and native lock-screen controls.
              </p>
              <ol className="mt-4 space-y-3 text-sm text-zinc-200">
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs text-rose-400 mt-0.5 tabular-nums">01</span>
                  <span>
                    Tap the <Share className="inline w-4 h-4 mx-0.5 text-zinc-100 -mt-0.5" />{' '}
                    <strong className="font-semibold text-white">Share</strong> button in Safari.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs text-rose-400 mt-0.5 tabular-nums">02</span>
                  <span>
                    Scroll down and tap <strong className="font-semibold text-white">Add to Home Screen</strong>.
                  </span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-6 w-full min-h-[44px] rounded-xl bg-white text-zinc-950 font-semibold text-sm active:scale-[0.98] transition-transform cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
