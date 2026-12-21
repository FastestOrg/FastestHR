import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/600.css";
import App from "./App.tsx";
import "./index.css";
import { initPerformanceMonitoring } from "./lib/performance";
import { registerServiceWorker } from "./service-worker-registration";
import posthog from 'posthog-js';

async function initAnalytics() {
  let token = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN;
  let host = import.meta.env.VITE_POSTHOG_HOST || 'https://us.i.posthog.com';

  // Fetch dynamically from Supabase Secrets without blocking app mount
  if (!token) {
    try {
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/get-posthog-config`, {
        headers: {
          'apikey': import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        }
      });
      if (response.ok) {
        const data = await response.json();
        token = data.token;
        host = data.host || host;
      }
    } catch {
      // Non-fatal: analytics should never block or break offline mobile startup
    }
  }

  if (token) {
    posthog.init(token, {
      api_host: host,
      defaults: '2026-01-30',
      enable_recording_console_log: true,
      capture_performance: true,
    });
  }
}

// Mount React immediately for instant mobile cold start
createRoot(document.getElementById("root")!).render(<App />);

initPerformanceMonitoring();

// Skip web Service Worker inside Capacitor WebView to avoid stale asset caches
if (!Capacitor.isNativePlatform()) {
  registerServiceWorker();
}

void initAnalytics();
