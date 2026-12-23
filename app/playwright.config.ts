import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

const PORT = 4174;
const API_PORT = 8091;
const IDP_PORT = 9098;

/** Runs against the production build: the service worker exists only there. */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: { ...devices['Pixel 7'], channel: 'chrome', baseURL: `http://localhost:${PORT}` },
  // Browsers on one computer share its notifications and clear each other's, so tests that show
  // them run last, one at a time.
  projects: [
    { name: 'app', grepInvert: /@alone/ },
    { name: 'alone', grep: /@alone/, dependencies: ['app'], workers: 1 },
  ],
  // The real server with a fake Google. The database comes from `make db`.
  webServer: [
    {
      command: 'go run ./cmd/fakeidp',
      cwd: '../server',
      port: IDP_PORT,
      env: { FAKEIDP_PORT: String(IDP_PORT) },
    },
    {
      command: 'go run ./cmd/server migrate && go run ./cmd/server',
      cwd: '../server',
      port: API_PORT,
      env: {
        PORT: String(API_PORT),
        PUBLIC_URL: `http://localhost:${PORT}`,
        DATABASE_URL: 'postgres://ladder:ladder@localhost:55432/ladder',
        OIDC_ISSUER: `http://localhost:${IDP_PORT}`,
        GOOGLE_CLIENT_ID: 'e2e',
        GOOGLE_CLIENT_SECRET: 'e2e',
        ALLOWED_EMAILS: 'dev@example.com',
        OAUTH_CLIENTS: `http://localhost:${IDP_PORT}`,
        // Any 32 bytes are a key. Without Google's part nothing is sent by itself.
        VAPID_PRIVATE_KEY: randomBytes(32).toString('base64url'),
      },
    },
    {
      // Another preview of the same build, for example `make preview`, does not get in the way.
      command: `npx vite preview --port ${PORT} --strictPort --bypass-lock`,
      port: PORT,
      env: { API_ORIGIN: `http://localhost:${API_PORT}` },
    },
  ],
});
