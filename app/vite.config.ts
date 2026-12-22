import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      workbox: {
        // Lessons and fonts have to be there before the first offline launch.
        globPatterns: ['**/*.{js,css,html,svg,png,json,woff2}'],
        globIgnores: ['**/*-{greek,greek-ext,vietnamese}-*', '404.html'],
      },
      manifest: {
        name: 'AI Ladder',
        short_name: 'AI Ladder',
        description: 'Шлях до AI Platform Engineer: 15 хвилин на день',
        lang: 'uk',
        display: 'standalone',
        start_url: '/',
        background_color: '#0f1416',
        theme_color: '#0f1416',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'] },
});
