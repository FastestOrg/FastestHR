import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

interface PullToRefreshProps {
  children: React.ReactNode;
  enabled: boolean;
}

const PULL_THRESHOLD = 72;

export function PullToRefresh({ children, enabled }: PullToRefreshProps) {
  const queryClient = useQueryClient();
  const startYRef = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  if (!enabled) {
    return <>{children}</>;
  }

  const handleTouchStart = (e: React.TouchEvent) => {
    if (refreshing || window.scrollY > 4) return;
    startYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (startYRef.current === null || refreshing) return;
    if (window.scrollY > 4) {
      startYRef.current = null;
      setPullDistance(0);
      return;
    }
    const delta = (e.touches[0]?.clientY ?? 0) - startYRef.current;
    if (delta > 0) {
      setPullDistance(Math.min(delta * 0.45, 96));
    }
  };

  const handleTouchEnd = async () => {
    if (startYRef.current === null) return;
    startYRef.current = null;

    if (pullDistance >= PULL_THRESHOLD && !refreshing) {
      setRefreshing(true);
      setPullDistance(48);
      if (Capacitor.isNativePlatform()) {
        void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      }
      try {
        await queryClient.invalidateQueries({ refetchType: 'active' });
      } finally {
        setTimeout(() => {
          setRefreshing(false);
          setPullDistance(0);
        }, 350);
      }
    } else {
      setPullDistance(0);
    }
  };

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={() => void handleTouchEnd()}
      className="relative flex-1 flex flex-col min-w-0 max-w-full"
    >
      {(pullDistance > 12 || refreshing) && (
        <div
          className="flex items-center justify-center overflow-hidden transition-all duration-150"
          style={{ height: `${pullDistance}px` }}
        >
          <div className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background/90 px-3 py-1 text-[11px] font-medium text-muted-foreground shadow-sm">
            <RefreshCw
              className={`h-3.5 w-3.5 text-primary ${refreshing ? 'animate-spin' : ''}`}
              style={{
                transform: refreshing ? undefined : `rotate(${Math.min(pullDistance * 4, 360)}deg)`,
              }}
            />
            <span>
              {refreshing
                ? 'Refreshing...'
                : pullDistance >= PULL_THRESHOLD
                  ? 'Release to refresh'
                  : 'Pull to refresh'}
            </span>
          </div>
        </div>
      )}
      {children}
    </div>
  );
}
