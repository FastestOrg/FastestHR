import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.fastesthr',
  appName: 'FastestHR',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    allowNavigation: [
      'fastesthr.com',
      '*.fastesthr.com',
      '*.supabase.co',
      'checkout.razorpay.com',
    ],
  },
  plugins: {
    SplashScreen: {
      backgroundColor: '#09090b',
      launchAutoHide: false,
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#09090b',
    },
  },
};

export default config;
