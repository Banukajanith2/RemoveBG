import { defineConfig } from '@playwright/test';

// Runs against the production build served by `vite preview` (real CSP and COOP/COEP
// headers). Uses the locally installed Chrome, so Playwright downloads no browser.
// Only the WASM path is asserted here. Headless WebGPU is not treated as verified.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 240_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    channel: 'chrome',
    acceptDownloads: true,
  },
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 300_000,
  },
});
