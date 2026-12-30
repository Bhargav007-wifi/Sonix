import './mobileApi';
import './hideLanBadge';
import './playlists';
import './beatTheme';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  try {
    registerSW({
      immediate: true,
      onRegisterError() {
        // Silently ignore SW registration restrictions in sandboxed/iframe contexts
      },
    });
  } catch {
    // Ignore restricted storage/serviceWorker environments
  }
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-[100dvh] w-full flex flex-col items-center justify-center bg-[#070709] text-zinc-100 p-6 text-center">
          <h1 className="text-xl font-bold text-white">Sonix encountered an unexpected error</h1>
          <p className="mt-2 text-sm text-zinc-400 max-w-sm">
            Reload the page to restore playback and your current session.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 min-h-[44px] px-5 rounded-xl bg-rose-500 text-white text-sm font-semibold cursor-pointer"
          >
            Reload Sonix
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
