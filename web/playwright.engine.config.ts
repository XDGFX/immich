// Immich fork: the darkroom against the real browser engine bundle (static/engine, not in git), run
// with `pnpm run test:engine`. It is not part of the medium suite: it needs the bundle and fails,
// rather than skips, without one. Vite's dev server serves the bundle in place instead of copying
// its 1.4 GB into a production build.
import { defineConfig, firefox as firefoxBrowser } from '@playwright/test';
import { CHROMIUM_ARGS, launchOptions } from '../engine/scripts/browsers.mjs';
import base from './playwright.config.ts';

const port = 3102;
const baseURL = `http://127.0.0.1:${port}`;
// Launched as ../engine/scripts/browsers.mjs says: WebGPU in headless Chromium; Firefox headed (headless
// Firefox offers no adapter here), its window off-screen.
const chromium = { browserName: 'chromium' as const, launchOptions: { args: CHROMIUM_ARGS } };
const { headless, ...firefoxLaunch } = launchOptions('firefox', { firefox: firefoxBrowser });
const firefox = { browserName: 'firefox' as const, headless, launchOptions: firefoxLaunch };
// The latency spec measures rather than checks, so its projects exist only with LATENCY set
// (`LATENCY=1 pnpm run test:engine --project chromium-latency`). It runs on a laptop's screen (a
// 16-inch MacBook Pro's) unless LATENCY_SCREEN names another as `<width>x<height>@<ratio>`
// (2560x1440@2 for a 27-inch 5K display). WebKit's page crashes on teardown, after the measurement.
const [, width, height, ratio] = /^(\d+)x(\d+)@(\d+)$/.exec(process.env.LATENCY_SCREEN ?? '1728x1117@2') ?? [];
const laptop = { viewport: { width: Number(width), height: Number(height) }, deviceScaleFactor: Number(ratio) };
const latency = /darkroom-latency\.spec\.ts/;
// The memory spec measures too: its projects exist only with MEMORY set
// (`MEMORY=1 pnpm run test:engine --project chromium-memory`). Chromium may collect garbage on demand.
const memory = /darkroom-memory\.spec\.ts/;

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
    { name: 'chromium', use: chromium, testIgnore: [latency, memory] },
    // Firefox: no Display P3 canvases.
    {
      name: 'firefox',
      use: firefox,
      testMatch: /(darkroom-raw|engine-resident|engine-color-space)\.spec\.ts/,
    },
    ...(process.env.LATENCY
      ? [
          { name: 'chromium-latency', use: { ...chromium, ...laptop }, testMatch: latency },
          {
            name: 'firefox-latency',
            use: { ...firefox, ...laptop },
            testMatch: latency,
          },
          { name: 'webkit-latency', use: { browserName: 'webkit' as const, ...laptop }, testMatch: latency },
        ]
      : []),
    ...(process.env.MEMORY
      ? [
          {
            name: 'chromium-memory',
            use: {
              ...chromium,
              launchOptions: {
                args: [...chromium.launchOptions.args, '--enable-precise-memory-info', '--js-flags=--expose-gc'],
              },
            },
            testMatch: memory,
          },
          { name: 'firefox-memory', use: firefox, testMatch: memory },
        ]
      : []),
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
