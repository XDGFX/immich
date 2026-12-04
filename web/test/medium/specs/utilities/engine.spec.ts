// Immich fork (#29): the browser engine loads in the web app and renders an original with a film.
// Needs the engine bundle (engine/scripts/build-wasm.sh, then a web build) and the engine fixtures
// (engine/scripts/fixtures.mjs); without the bundle it is skipped, unless IMMICH_ENGINE_REQUIRED
// is set, as engine/scripts/test-web-page.sh sets it.
import { expect, test } from '#test/medium/fixtures.ts';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const bundle = new URL('../../../../static/engine/immich-engine.js', import.meta.url);
const fixtures = process.env.IMMICH_ENGINE_FIXTURES ?? join(homedir(), '.cache', 'immich-engine-fixtures');
const original = join(fixtures, 'originals', 'gh5.rw2');

// WebGPU as engine/scripts/test-webgpu-gate.mjs asks Chromium for it.
test.use({ launchOptions: { args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-gpu'] } });

test.describe('engine check page', () => {
  test.skip(
    !existsSync(bundle) && !process.env.IMMICH_ENGINE_REQUIRED,
    'The browser engine is not built: run engine/scripts/build-wasm.sh',
  );

  test('renders an original with a film and logs which path developed it', async ({ page, logger }) => {
    test.setTimeout(300_000);
    expect(existsSync(original), `${original} is missing: run engine/scripts/fixtures.mjs fetch`).toBe(true);
    const logs: string[] = [];
    page.on('console', (message) => {
      logs.push(message.text());
    });

    await page.goto('/utilities/engine');
    const input = page.getByLabel('Original');
    await expect(input).toBeEnabled({ timeout: 120_000 });
    await input.setInputFiles(original);

    const status = page.getByTestId('engine-status');
    await expect(status).toHaveAttribute('data-backend', /^(webgpu|simd|reference)$/, { timeout: 240_000 });
    const backend = await status.getAttribute('data-backend');
    const logged =
      backend === 'webgpu' ? '[engine] developing on WebGPU' : `[engine] developing on the CPU (wasm ${backend})`;
    expect(logs).toContain(logged);
    // Where the browser's WebGPU cannot run the kernels, the engine logs the module's abort and
    // carries on on the CPU; those two errors are the only ones it may log.
    for (const fallback of [/halide_webgpu_initialize_kernels failed/, /(^|\] )Aborted\(\)$/]) {
      if (logs.every((text) => !fallback.test(text))) {
        continue;
      }
      expect(backend).not.toBe('webgpu');
      expect(logger.error).toHaveBeenCalledWith(fallback);
    }
  });
});
