// Immich fork: a camera raw in the darkroom with the real engine, in each browser of the engine
// config (Chromium and Firefox): the preview, the 1:1 view and the scopes draw, and nothing fails.
// Firefox has no Display P3 canvases (the engine renders sRGB for it); it develops on WebGPU, as the
// kernels bind no more storage buffers than WebGPU's default. Needs the bundle and
// originals/d3200.nef in the fixtures directory, as darkroom-camera-profile.spec.ts does.
import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const bundle = new URL('../../static/engine/immich-engine.js', import.meta.url);
const fixtures = process.env.IMMICH_ENGINE_FIXTURES || join(homedir(), '.cache', 'immich-engine-fixtures');
const RAW = 'originals/d3200.nef';

/**
The mean level and the count of distinct levels of a canvas's pixels, drawn into a 2D canvas (the
preview's may be a GPU canvas, which has no 2D context): a black or blank one fails.
*/
const drawn = (canvas: HTMLCanvasElement) => {
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const context = copy.getContext('2d')!;
  context.drawImage(canvas, 0, 0);
  const { data } = context.getImageData(0, 0, copy.width, copy.height);
  let sum = 0;
  const levels = new Set<number>();
  for (let index = 0; index < data.length; index += 4) {
    sum += data[index] + data[index + 1] + data[index + 2];
    levels.add(data[index + 1]);
  }
  return { width: canvas.width, height: canvas.height, mean: sum / ((data.length / 4) * 3), levels: levels.size };
};

test('a camera raw draws its preview, 1:1 view and scopes', async ({ page, data, api, app, browserName }) => {
  expect(existsSync(bundle), `No engine bundle at ${bundle.pathname}: copy or build static/engine`).toBe(true);
  expect(existsSync(join(fixtures, RAW)), `No ${RAW} in ${fixtures}: fetch the fixtures`).toBe(true);
  const failures: string[] = [];
  const engine: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (text.startsWith('[darkroom]') && /failed/.test(text)) {
      failures.push(text);
    }
    if (text.startsWith('[engine]') || /developing on the CPU/.test(text)) {
      engine.push(text);
    }
  });
  page.on('pageerror', (error) => {
    failures.push(error.message);
  });

  const bytes = new Uint8Array(readFileSync(join(fixtures, RAW)));
  const asset = factory.asset({ originalFileName: 'DSC_0001.NEF', originalPath: '/photos/DSC_0001.NEF' });
  data.addAssets(asset);
  api.on({ downloadAsset: () => ({ body: bytes, contentType: 'application/octet-stream' }) });

  await page.goto(Route.viewAsset({ id: asset.id }));
  await app.viewer.waitForAsset(asset);
  await page.keyboard.press('e');
  await expect(page.getByTestId('darkroom')).toHaveAttribute('data-ready', 'true');
  const preview = page.getByTestId('darkroom-preview');
  await expect(preview).toHaveAttribute('data-engine', 'ready', { timeout: 300_000 });
  await expect
    .poll(async () => Number(await preview.getAttribute('data-frames')), { timeout: 300_000 })
    .toBeGreaterThan(0);

  // The preview: the raw, not black.
  const shown = await page.locator('canvas[data-view="after"]').evaluate(drawn);
  expect(shown.width).toBeGreaterThan(100);
  expect(shown.mean, `the preview is black: ${JSON.stringify(shown)}`).toBeGreaterThan(20);
  expect(shown.levels).toBeGreaterThan(50);
  // Both develop on WebGPU (Firefox headed: headless offers no adapter here) once the GPU is warm,
  // which shows in the frames after it: exposure is nudged until one comes from the expected backend.
  const expected = process.env.IMMICH_ENGINE_BACKEND ?? 'webgpu';
  const exposure = page
    .locator('[data-panel="light"]')
    .getByRole('slider', { name: 'darkroom_control_exposure', exact: true });
  let nudge = 0;
  await expect
    .poll(
      async () => {
        const backendNow = await preview.getAttribute('data-backend');
        if (backendNow !== expected) {
          const frames = Number(await preview.getAttribute('data-frames'));
          nudge = nudge === 0 ? 0.1 : 0;
          await exposure.evaluate((input: HTMLInputElement, value) => {
            input.value = String(value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
          }, nudge);
          await expect.poll(async () => Number(await preview.getAttribute('data-frames'))).toBeGreaterThan(frames);
        }
        return backendNow;
      },
      { timeout: 300_000, intervals: [5000] },
    )
    .toBe(expected);
  const backend = expected;

  // The 1:1 view.
  const loupe = page.getByTestId('darkroom-loupe');
  await loupe.getByRole('button', { name: 'darkroom_loupe_pan', exact: true }).scrollIntoViewIfNeeded();
  await expect(loupe).toHaveAttribute('data-status', 'ready', { timeout: 300_000 });
  const detail = await loupe.locator('canvas').evaluate(drawn);
  expect(detail.mean, `the 1:1 view is black: ${JSON.stringify(detail)}`).toBeGreaterThan(20);
  expect(detail.levels).toBeGreaterThan(20);

  // The scopes, drawn from the preview's pixels.
  const scopes = await page
    .locator('[aria-label="darkroom_develop"] .scopes canvas')
    .first()
    .evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      let lit = 0;
      for (let index = 3; index < data.length; index += 4) {
        lit += data[index] > 0 ? 1 : 0;
      }
      return lit;
    });
  expect(scopes, 'the scopes drew nothing').toBeGreaterThan(100);
  // They name the space of the values they read: the engine renders sRGB where canvases have no P3.
  await expect(page.locator('[aria-label="darkroom_develop"]').getByTestId('scope-color-space')).toHaveText(
    browserName === 'firefox' ? 'darkroom_scope_space_srgb' : 'darkroom_scope_space_p3',
  );

  expect(failures, failures.join('\n')).toEqual([]);
  // What it looked like, beside the test's results (test-results/, not committed).
  await page.screenshot({ path: test.info().outputPath(`darkroom-${browserName}.png`) });
  console.log(
    `${browserName}: preview ${shown.width}x${shown.height} mean ${shown.mean.toFixed(1)}, 1:1 mean ${detail.mean.toFixed(1)}, backend ${backend}; ${engine.join(' | ')}`,
  );
});
