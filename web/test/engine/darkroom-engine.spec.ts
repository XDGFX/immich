// Immich fork: the darkroom drawing with the real browser engine (the bundle in static/engine, of the API version the app expects).
// Run with `pnpm --dir web run test:engine`; it fails without the bundle. The original is synthetic,
// made by the test (synthetic-png.ts), so it carries no licence. The API is the medium suite's mock.
import { ENGINE_API_VERSION } from '#lib/engine/engine.ts';
import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import type { Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { syntheticPng } from './synthetic-png.ts';

const bundle = new URL('../../static/engine/immich-engine.js', import.meta.url);
/** The backend expected with the WebGPU launch flags; IMMICH_ENGINE_BACKEND=simd for a machine without a GPU. */
const expectedBackend = process.env.IMMICH_ENGINE_BACKEND ?? 'webgpu';

const preview = (page: Page) => page.getByTestId('darkroom-preview');

/** The after view's pixels once the preview has drawn more than `after` frames. */
const frameAfter = async (page: Page, after: number) => {
  await expect
    .poll(async () => Number(await preview(page).getAttribute('data-frames')), { timeout: 240_000 })
    .toBeGreaterThan(after);
  // A frame or two may still be queued behind the one counted; let the preview settle.
  let frames = Number(await preview(page).getAttribute('data-frames'));
  for (;;) {
    await page.waitForTimeout(1500);
    const now = Number(await preview(page).getAttribute('data-frames'));
    if (now === frames) {
      break;
    }
    frames = now;
  }
  const pixels = await page.locator('canvas[data-view="after"]').evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d')!;
    return [...context.getImageData(0, 0, canvas.width, canvas.height).data];
  });
  return { frames, pixels };
};

const mean = (pixels: number[]) => {
  let sum = 0;
  let count = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    sum += pixels[index] + pixels[index + 1] + pixels[index + 2];
    count += 3;
  }
  return sum / count;
};

/** The mean of one channel: 0 red, 1 green, 2 blue. */
const channelMean = (pixels: number[], channel: number) => {
  let sum = 0;
  for (let index = channel; index < pixels.length; index += 4) {
    sum += pixels[index];
  }
  return sum / (pixels.length / 4);
};

const differing = (a: number[], b: number[]) => {
  let count = 0;
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) {
      count++;
    }
  }
  return count;
};

const slide = async (page: Page, panel: string, key: string, value: number) => {
  await page
    .locator(`[data-panel="${panel}"]`)
    .getByRole('slider', { name: key, exact: true })
    .evaluate((input: HTMLInputElement, next) => {
      input.value = String(next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
};

test.describe('the darkroom with the real engine', () => {
  test('draws the preview, follows exposure and grain, and renders the film panel’s patches', async ({
    page,
    data,
    api,
    app,
  }) => {
    expect(existsSync(bundle), `No engine bundle at ${bundle.pathname}: copy or build static/engine`).toBe(true);
    const engineLogs: string[] = [];
    page.on('console', (message) => {
      if (message.text().startsWith('[engine]')) {
        engineLogs.push(message.text());
      }
    });

    const original = new Uint8Array(syntheticPng());
    const asset = factory.asset({ originalFileName: 'synthetic.png', originalPath: '/photos/synthetic/synthetic.png' });
    data.addAssets(asset);
    api.on({ downloadAsset: () => ({ body: original, contentType: 'image/png' }) });

    await page.goto(Route.viewAsset({ id: asset.id }));
    await app.viewer.waitForAsset(asset);
    const version = await page.evaluate(async (url) => {
      const engine = (await import(/* @vite-ignore */ url)) as { ENGINE_API_VERSION: number };
      return engine.ENGINE_API_VERSION;
    }, '/engine/immich-engine.js');
    expect(version, `the bundle in static/engine must report API version ${ENGINE_API_VERSION}`).toBe(
      ENGINE_API_VERSION,
    );
    await page.keyboard.press('e');
    await expect(page.getByTestId('darkroom')).toHaveAttribute('data-ready', 'true');
    await expect(preview(page)).toHaveAttribute('data-engine', 'ready');

    // Opening draws a preview, on the expected backend.
    const opened = await frameAfter(page, 0);
    expect(mean(opened.pixels)).toBeGreaterThan(10);
    // The engine starts on the CPU and moves to WebGPU once its warm-up has compiled, so the first
    // frame may be either; later frames are on the expected backend (asserted below).
    await expect(preview(page)).toHaveAttribute('data-backend', /^(webgpu|simd)$/);

    // A lower Temperature is cooler, as the contract has it: blue rises against red.
    await slide(page, 'light', 'darkroom_control_temperature', 4000);
    const cooled = await frameAfter(page, opened.frames);
    const balance = (pixels: number[]) => channelMean(pixels, 2) - channelMean(pixels, 0);
    expect(balance(cooled.pixels)).toBeGreaterThan(balance(opened.pixels) + 5);
    await slide(page, 'light', 'darkroom_control_temperature', 6504);
    const neutral = await frameAfter(page, cooled.frames);

    // Exposure up brightens it.
    await slide(page, 'light', 'darkroom_control_exposure', 1.5);
    const exposed = await frameAfter(page, neutral.frames);
    expect(mean(exposed.pixels)).toBeGreaterThan(mean(neutral.pixels) + 5);

    // With Film off, our grain changes the picture, and switching the Grain panel off removes it.
    await page.locator('[data-panel="film"]').getByRole('switch').click();
    await slide(page, 'grain', 'darkroom_control_amount', 80);
    const grainy = await frameAfter(page, exposed.frames);
    await page.locator('[data-panel="grain"]').getByRole('switch').click();
    const smooth = await frameAfter(page, grainy.frames);
    expect(differing(grainy.pixels, smooth.pixels)).toBeGreaterThan(grainy.pixels.length / 20);
    await expect(preview(page)).toHaveAttribute('data-backend', expectedBackend);
    expect(engineLogs.join('\n')).toContain(
      expectedBackend === 'webgpu' ? 'developing on WebGPU' : 'developing on the CPU',
    );

    // The film panel's patches render through the chosen stock: a colour film's differ from a
    // black-and-white film's, which are grey.
    const patchColours = async (stock: string) => {
      await page.locator('[data-panel="film"]').getByRole('combobox').selectOption(stock);
      await expect(page.getByTestId('darkroom-stock')).toHaveAttribute('data-stock', stock);
      const patches = page.getByTestId('darkroom-stock-patches').locator('i');
      await expect(patches).toHaveCount(6, { timeout: 240_000 });
      return patches.evaluateAll((items) =>
        items.map((item) => (getComputedStyle(item).backgroundColor.match(/\d+/g) ?? []).slice(0, 3).map(Number)),
      );
    };
    const colour = await patchColours('portra400');
    const blackAndWhite = await patchColours('trix400');
    expect(new Set(colour.map((rgb) => rgb.join(','))).size).toBe(6);
    expect(blackAndWhite).not.toEqual(colour);
    for (const [r, g, b] of blackAndWhite) {
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(3);
    }

    // The film's strength and halation reach the engine: strength 0 prints as Film off, and a
    // halation away from the stock's own changes the film's rendering.
    await page.locator('[data-panel="film"]').getByRole('switch').click();
    const filmFrame = await frameAfter(page, smooth.frames);
    await slide(page, 'film', 'darkroom_control_strength', 0);
    const noStrength = await frameAfter(page, filmFrame.frames);
    expect(differing(filmFrame.pixels, noStrength.pixels)).toBeGreaterThan(filmFrame.pixels.length / 20);
    await slide(page, 'film', 'darkroom_control_strength', 100);
    const fullStrength = await frameAfter(page, noStrength.frames);
    await slide(page, 'film', 'darkroom_control_halation', 6);
    const halated = await frameAfter(page, fullStrength.frames);
    expect(differing(fullStrength.pixels, halated.pixels)).toBeGreaterThan(0);
  });
});
