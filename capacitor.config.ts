import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.dailygrats.app',
  appName: 'DailyGrats',
  webDir: 'dist/daily-grats/browser',
  plugins: {
    SystemBars: {
      insetsHandling: 'disable',
      style: 'DARK'
    }
  }
};

export default config;
