import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __sonixDeferredInstallPrompt?: BeforeInstallPromptEvent | null;
    Capacitor?: { isNativePlatform?: () => boolean };
  }
}

function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const isDesktopExe =
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost') &&
    window.location.port === '8765';
  const isCapacitor = Boolean(window.Capacitor?.isNativePlatform?.());
  return isDesktopExe || isCapacitor;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() => {
    if (typeof window === 'undefined' || isNativeShell()) return null;
    return window.__sonixDeferredInstallPrompt ?? null;
  });
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (isNativeShell()) return true;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    );
  });
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    if (isNativeShell()) {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return;
    }

    const standaloneQuery = window.matchMedia('(display-mode: standalone)');
    const checkStandalone = () => {
      const standalone =
        standaloneQuery.matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true;
      setIsInstalled(standalone);
    };
    checkStandalone();

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));

    if (window.__sonixDeferredInstallPrompt) {
      setDeferredPrompt(window.__sonixDeferredInstallPrompt);
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__sonixDeferredInstallPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handleEarlyInstallable = () => {
      if (window.__sonixDeferredInstallPrompt) {
        setDeferredPrompt(window.__sonixDeferredInstallPrompt);
      }
    };

    const handleAppInstalled = () => {
      window.__sonixDeferredInstallPrompt = null;
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('sonix:installable', handleEarlyInstallable);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('sonix:installed', handleAppInstalled);
    standaloneQuery.addEventListener?.('change', checkStandalone);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('sonix:installable', handleEarlyInstallable);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('sonix:installed', handleAppInstalled);
      standaloneQuery.removeEventListener?.('change', checkStandalone);
    };
  }, []);

  const install = useCallback(async () => {
    const promptEvent = deferredPrompt || window.__sonixDeferredInstallPrompt;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      window.__sonixDeferredInstallPrompt = null;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        setIsInstalled(true);
        return true;
      }
    } catch {
      window.__sonixDeferredInstallPrompt = null;
      setDeferredPrompt(null);
    }
    return false;
  }, [deferredPrompt]);

  return {
    isInstallable: !isInstalled && !!deferredPrompt,
    isInstalled,
    isIOS: !isInstalled && isIOS,
    install,
  };
}
