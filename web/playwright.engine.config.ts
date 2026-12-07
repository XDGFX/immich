// Immich fork: the darkroom against the real browser engine bundle (static/engine, not in git), run
// with `pnpm run test:engine`. It is not part of the medium suite: it needs the bundle and fails,
// rather than skips, without one. Vite's dev server serves the bundle in place instead of copying
// its 1.4 GB into a production build.
import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

const port = 3102;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  ...base,
  testDir: './test/engine',
  outputDir: './test-results/engine',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 600_000,
  expect: { timeout: 120_000 },
  use: {
    ...base.use,
    baseURL,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        // WebGPU in headless Chromium, as engine/README.md launches it.
        launchOptions: { args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-gpu'] },
      },
    },
    // Firefox: no Display P3 canvases, and a WebGPU too small for the kernels, so the CPU.
    { name: 'firefox', use: { browserName: 'firefox' }, testMatch: /darkroom-raw\.spec\.ts/ },
  ],
  webServer: {
    command: `pnpm exec vite dev --host 127.0.0.1 --port ${port} --strictPort --logLevel silent`,
    url: baseURL,
    timeout: 180_000,
    reuseExistingServer: false,
    env: { IMMICH_SERVER_URL: 'http://127.0.0.1:1' },
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
