import { useEffect, useState } from 'react';
import { WifiOff, RefreshCw } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';

export function OfflineBanner() {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    if (Capacitor.isNativePlatform()) {
      void Network.getStatus()
        .then((status) => setIsOnline(status.connected))
        .catch(() => {});
    }

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (isOnline) return null;

  const handleRetry = async () => {
    setChecking(true);
    try {
      if (Capacitor.isNativePlatform()) {
        const status = await Network.getStatus();
        setIsOnline(status.connected);
        if (status.connected) {
          window.dispatchEvent(new Event('online'));
        }
      } else {
        setIsOnline(navigator.onLine);
      }
    } finally {
      setTimeout(() => setChecking(false), 400);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-between gap-2 bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-xs text-amber-900 dark:text-amber-200"
    >
      <div className="flex items-center gap-2 min-w-0">
        <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-500" />
        <span className="truncate font-medium">
          Offline mode — showing cached data. Changes will sync when reconnected.
        </span>
      </div>
      <button
        type="button"
        onClick={() => void handleRetry()}
        disabled={checking}
        className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold hover:bg-amber-500/20 shrink-0 min-h-0"
      >
        <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
        Retry
      </button>
    </div>
  );
}
