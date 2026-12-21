import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Network } from '@capacitor/network';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { AppUpdate, AppUpdateAvailability } from '@capawesome/capacitor-app-update';
import { useAuthStore } from '@/store/auth-store';
import { useTheme } from '@/hooks/use-theme';
import { initNativePushNotifications } from '@/lib/native-push';

const ROOT_ROUTES = new Set(['/', '/login', '/dashboard']);

export function NativeAppBridge() {
  const navigate = useNavigate();
  const location = useLocation();
  const initialized = useAuthStore((s) => s.initialized);
  const { theme } = useTheme();
  const splashHiddenRef = useRef(false);

  // Sync native StatusBar with active theme
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const syncStatusBar = async () => {
      try {
        if (theme === 'dark') {
          await StatusBar.setStyle({ style: Style.Dark });
          await StatusBar.setBackgroundColor({ color: '#09090b' });
        } else {
          await StatusBar.setStyle({ style: Style.Light });
          await StatusBar.setBackgroundColor({ color: '#f8fafc' });
        }
      } catch {
        // Ignore on unsupported platforms
      }
    };

    void syncStatusBar();
  }, [theme]);

  // Hide native splash only after auth & app shell are initialized (with safety timeout)
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || splashHiddenRef.current) return;

    const hideSplash = () => {
      if (splashHiddenRef.current) return;
      splashHiddenRef.current = true;
      void SplashScreen.hide({ fadeOutDuration: 200 }).catch(() => {});
    };

    if (initialized) {
      hideSplash();
      return;
    }

    const fallbackTimer = setTimeout(hideSplash, 4000);
    return () => clearTimeout(fallbackTimer);
  }, [initialized]);

  // Hardware back button navigation
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const backPromise = CapApp.addListener('backButton', ({ canGoBack }) => {
      if (ROOT_ROUTES.has(location.pathname) || !canGoBack) {
        void CapApp.exitApp();
      } else {
        window.history.back();
      }
    });

    return () => {
      void backPromise.then((handle) => handle.remove());
    };
  }, [location.pathname]);

  // Deep link & Android App Links router
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const urlPromise = CapApp.addListener('appUrlOpen', ({ url }) => {
      try {
        const parsed = new URL(url);
        let path = parsed.pathname || '/';
        if (parsed.protocol === 'com.fastesthr:' && parsed.hostname) {
          path = `/${parsed.hostname}${parsed.pathname === '/' ? '' : parsed.pathname}`;
        }
        const target = `${path}${parsed.search}${parsed.hash}`;
        navigate(target);
      } catch {
        // Ignore malformed URLs
      }
    });

    return () => {
      void urlPromise.then((handle) => handle.remove());
    };
  }, [navigate]);

  // Bridge native Network status changes to window online/offline events for offline-sync
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const netPromise = Network.addListener('networkStatusChange', (status) => {
      window.dispatchEvent(new Event(status.connected ? 'online' : 'offline'));
    });

    return () => {
      void netPromise.then((handle) => handle.remove());
    };
  }, []);

  // Open external links in system Custom Tabs instead of trapping users in the WebView
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const handleLinkClick = (event: MouseEvent) => {
      const target = (event.target as HTMLElement | null)?.closest('a');
      if (!target) return;

      const href = target.getAttribute('href');
      if (!href || !href.startsWith('http')) return;

      try {
        const url = new URL(href);
        const isInternal =
          url.hostname === 'fastesthr.com' ||
          url.hostname.endsWith('.fastesthr.com') ||
          url.hostname === 'localhost';
        if (!isInternal) {
          event.preventDefault();
          void Browser.open({ url: href });
        }
      } catch {
        // Ignore invalid URLs
      }
    };

    document.addEventListener('click', handleLinkClick);
    return () => document.removeEventListener('click', handleLinkClick);
  }, []);

  // Initialize FCM push notification channels & tap-to-navigate deep links
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let cleanup = () => {};
    void initNativePushNotifications((route) => navigate(route)).then((dispose) => {
      cleanup = dispose;
    });

    return () => {
      cleanup();
    };
  }, [navigate]);

  // Prompt Play Store in-app update when a newer release is available
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;

    const checkUpdate = async () => {
      try {
        const info = await AppUpdate.getAppUpdateInfo();
        if (info.updateAvailability === AppUpdateAvailability.UPDATE_AVAILABLE) {
          if (info.flexibleUpdateAllowed) {
            await AppUpdate.startFlexibleUpdate();
            await AppUpdate.completeFlexibleUpdate();
          } else if (info.immediateUpdateAllowed) {
            await AppUpdate.performImmediateUpdate();
          }
        }
      } catch {
        // Safely ignore on sideloaded/debug builds without Play Store context
      }
    };

    void checkUpdate();
  }, []);

  return null;
}
