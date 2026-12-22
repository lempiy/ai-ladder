import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'AI Ladder',
        short_name: 'AI Ladder',
        description: 'Шлях до AI Platform Engineer: 15 хвилин на день',
        lang: 'uk',
        display: 'standalone',
        start_url: '/',
        background_color: '#0f1416',
        theme_color: '#0f1416',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
    }),
  ],
  test: { environment: 'jsdom' },
});
