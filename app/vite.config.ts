import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

/** In production Pages Functions do this: see functions/. */
const server = process.env.API_ORIGIN ?? 'http://localhost:8080';
const proxy = { '/api': server, '/mcp': server, '/.well-known': server };

export default defineConfig({
  server: { proxy },
  preview: { proxy },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      workbox: {
        // Lessons and fonts have to be there before the first offline launch.
        globPatterns: ['**/*.{js,css,html,svg,png,json,woff2}'],
        // Sign-in opens /api/... as a page: it has to reach the server, not the cached app.
        navigateFallbackDenylist: [/^\/api\//],
        globIgnores: ['**/*-{greek,greek-ext,vietnamese}-*', '404.html', 'push-sw.js'],
        importScripts: ['push-sw.js'],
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
