// Immich fork: the darkroom drawing with the real browser engine (the bundle in static/engine, of the API version the app expects).
// Run with `pnpm --dir web run test:engine`; it fails without the bundle. The original is synthetic,
// made by the test (synthetic-png.ts), so it carries no licence. The API is the medium suite's mock.
// Beside the develop controls it drives what only the bundle can show to be right: a crop and a
// quarter turn, the 1:1 view's frame, crop mode's whole photograph, a lens correction, a mask, and
// the orientation the decode applied, by which a Lightroom edit of a turned original is placed.
import { ENGINE_API_VERSION } from '#lib/engine/engine.ts';
import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import type { ResponseOf } from '#test/common/types.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { newEdit, newMask, type Edit } from '@immich/edit-model';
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
  const drawn = await page.locator('canvas[data-view="after"]').evaluate((canvas: HTMLCanvasElement) => {
    // Drawn into a 2D canvas: the preview's may be a GPU canvas, which has no 2D context.
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext('2d')!;
    context.drawImage(canvas, 0, 0);
    return {
      width: canvas.width,
      height: canvas.height,
      pixels: [...context.getImageData(0, 0, canvas.width, canvas.height).data],
    };
  });
  return { frames, ...drawn };
};

type Frame = Awaited<ReturnType<typeof frameAfter>>;

/** The mean level of a part of a frame, given as fractions of it. */
const meanIn = ({ width, height, pixels }: Frame, left: number, top: number, right: number, bottom: number) => {
  let sum = 0;
  let count = 0;
  for (let y = Math.floor(top * height); y < Math.ceil(bottom * height); y++) {
    for (let x = Math.floor(left * width); x < Math.ceil(right * width); x++) {
      const at = (y * width + x) * 4;
      sum += pixels[at] + pixels[at + 1] + pixels[at + 2];
      count += 3;
    }
  }
  return sum / count;
};

/** The mean difference between two frames of one size, in levels. */
const meanDifference = (a: Frame, b: Frame) => {
  let sum = 0;
  for (let index = 0; index < a.pixels.length; index++) {
    sum += Math.abs(a.pixels[index] - b.pixels[index]);
  }
  return sum / a.pixels.length;
};

type Fixtures = Pick<Parameters<Parameters<typeof test>[1]>[0], 'data' | 'api' | 'app'>;
type LightroomSource = ResponseOf<'getFotufilmEdits'>['lightroom'][number];

/** The synthetic original's size, and the photograph's when nothing turns it. */
const SIZE = { width: 600, height: 400 };

/**
Opens the editor on a synthetic original with a saved edit, a Lightroom edit or neither, and returns
the preview once it has settled. `original` is what immich-render would say of the file.
*/
const openOn = async (
  page: Page,
  { data, api, app }: Fixtures,
  {
    name,
    png = syntheticPng(SIZE.width, SIZE.height),
    edit,
    lightroom,
    original,
  }: {
    name: string;
    png?: Buffer;
    edit?: Edit;
    lightroom?: LightroomSource;
    original?: Partial<ResponseOf<'getFotufilmOriginal'>>;
  },
) => {
  expect(existsSync(bundle), `No engine bundle at ${bundle.pathname}: copy or build static/engine`).toBe(true);
  const asset = factory.asset({ originalFileName: name, originalPath: `/photos/synthetic/${name}`, ...SIZE });
  data.addAssets(asset);
  data.setFotufilmEdits(asset.id, {
    ...data.getFotufilmEdits(asset.id),
    ...(edit && { edits: [edit as never], currentId: edit.id }),
    ...(lightroom && { lightroom: [lightroom] }),
  });
  if (original) {
    data.setFotufilmOriginal(asset.id, original);
  }
  const bytes = new Uint8Array(png);
  api.on({ downloadAsset: () => ({ body: bytes, contentType: 'image/png' }) });

  await page.goto(Route.viewAsset({ id: asset.id }));
  await app.viewer.waitForAsset(asset);
  await page.keyboard.press('e');
  await expect(page.getByTestId('darkroom')).toHaveAttribute('data-ready', 'true');
  await expect(preview(page)).toHaveAttribute('data-engine', 'ready');
  return frameAfter(page, 0);
};

const editWith = (id: string, change: (edit: Edit) => void) => {
  const edit = newEdit({ id, name: id });
  change(edit);
  return edit;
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
      await page
        .locator('[data-panel="film"]')
        .getByRole('combobox', { name: 'darkroom_film_stock', exact: true })
        .selectOption(stock);
      await expect(page.getByTestId('darkroom-stock')).toHaveAttribute('data-stock', stock);
      const patches = page.getByTestId('darkroom-stock-patches').locator('i');
      await expect(patches).toHaveCount(6, { timeout: 240_000 });
      // The patches are the engine's pixels in their own space, named as color(display-p3 r g b)
      // (or color(srgb …)) in 0–1: read in levels.
      return patches.evaluateAll((items) =>
        items.map((item) => {
          const css = getComputedStyle(item).backgroundColor;
          const numbers = (css.replace(/^color\((display-p3|srgb)/, '').match(/[\d.]+/g) ?? []).map(Number);
          return css.startsWith('color(')
            ? numbers.slice(0, 3).map((value) => Math.round(value * 255))
            : numbers.slice(0, 3);
        }),
      );
    };
    const colour = await patchColours('portra400');
    const blackAndWhite = await patchColours('trix400');
    expect(new Set(colour.map((rgb) => rgb.join(','))).size).toBe(6);
    expect(blackAndWhite).not.toEqual(colour);
    for (const [r, g, b] of blackAndWhite) {
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(3);
    }

    // The film's strength and halation reach the engine: strength 0 prints as Film off, and the
    // Effects panel's halation changes the film's rendering. Choosing a film turned Film on.
    await expect(page.locator('[data-panel="film"]').getByRole('switch')).toBeChecked();
    const filmFrame = await frameAfter(page, smooth.frames);
    await slide(page, 'film', 'darkroom_control_strength', 0);
    const noStrength = await frameAfter(page, filmFrame.frames);
    expect(differing(filmFrame.pixels, noStrength.pixels)).toBeGreaterThan(filmFrame.pixels.length / 20);
    await slide(page, 'film', 'darkroom_control_strength', 100);
    const fullStrength = await frameAfter(page, noStrength.frames);
    await slide(page, 'effects', 'darkroom_control_halation_amount', 15);
    const halated = await frameAfter(page, fullStrength.frames);
    expect(differing(fullStrength.pixels, halated.pixels)).toBeGreaterThan(0);
  });

  test('renders a crop and a quarter turn, the 1:1 view in the cropped frame, and the whole photograph for crop mode', async ({
    page,
    data,
    api,
    app,
  }) => {
    // The middle half of the photograph's width, at its full height.
    const cropped = editWith('cropped', (edit) => Object.assign(edit.parts.crop, { left: 0.25, right: 0.75 }));
    const shown = await openOn(page, { data, api, app }, { name: 'cropped.png', edit: cropped });
    expect(shown.width / shown.height).toBeCloseTo(SIZE.width / 2 / SIZE.height, 2);

    // The 1:1 view takes its frame from the bundle's frameSize for the same request, and draws.
    const loupe = page.getByTestId('darkroom-loupe');
    await page.getByTestId('darkroom-loupe-toggle').click();
    await expect(loupe).toHaveAttribute('data-status', 'ready');
    await expect(loupe).toHaveAttribute('data-frame', `${SIZE.width / 2}x${SIZE.height}`);
    await expect(loupe).toHaveAttribute('data-drawn', /^\d+,\d+,\d+,\d+$/);

    // Crop mode is given the whole photograph to draw its frame over.
    await page.keyboard.press('r');
    const whole = page.getByTestId('darkroom-crop-photo').locator('canvas');
    await expect(whole).toBeVisible();
    await expect
      .poll(() => whole.evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.height))
      .toBeCloseTo(SIZE.width / SIZE.height, 2);

    const turned = editWith('turned', (edit) => (edit.parts.crop.quarterTurns = 1));
    const upright = await openOn(page, { data, api, app }, { name: 'turned.png', edit: turned });
    expect(upright.width / upright.height).toBeCloseTo(SIZE.height / SIZE.width, 2);
  });

  test('the edit is drawn again after the before view, and after split and side by side', async ({
    page,
    data,
    api,
    app,
  }) => {
    const opened = await openOn(page, { data, api, app }, { name: 'compare.png' });
    expect(mean(opened.pixels)).toBeGreaterThan(10);

    for (const keys of [
      ['\\', '\\'],
      ['Shift+Y', 'Shift+Y'],
      ['y', 'y'],
    ]) {
      const frames = Number(await preview(page).getAttribute('data-frames'));
      for (const key of keys) {
        await page.keyboard.press(key);
      }
      // A canvas made for the edit again is drawn on, with nothing changed.
      const back = await frameAfter(page, frames);
      expect(mean(back.pixels), `after ${keys.join(' ')}`).toBeGreaterThan(10);
    }
  });

  test('an edit asking for a built-in lens correction the file lacks draws the photo without it, and says so', async ({
    page,
    data,
    api,
    app,
  }) => {
    const plain = await openOn(page, { data, api, app }, { name: 'plain.png' });

    // A PNG carries no built-in correction: the engine refuses one (LensUnavailableError). Before the
    // fallback no frame was ever drawn, and openOn waited for one in vain.
    const asked = await openOn(
      page,
      { data, api, app },
      { name: 'asked-built-in.png', edit: editWith('built-in', (edit) => (edit.parts.lens.builtIn = true)) },
    );
    expect([asked.width, asked.height]).toEqual([plain.width, plain.height]);
    expect(Math.abs(mean(asked.pixels) - mean(plain.pixels))).toBeLessThan(1);
    await page.getByTestId('darkroom-status').click();
    await expect(page.getByTestId('darkroom-lens-fallback')).toHaveAttribute('data-used', 'none');
    await expect(page.getByTestId('darkroom-lens-fallback')).toContainText('darkroom_lens_fallback_built_in');
  });

  test('renders a lens correction, and a mask only where it selects', async ({ page, data, api, app }) => {
    const plain = await openOn(page, { data, api, app }, { name: 'plain.png' });

    // Lightroom's manual distortion needs no profile: the engine's own shape.
    const distorted = await openOn(
      page,
      { data, api, app },
      { name: 'distorted.png', edit: editWith('distorted', (edit) => (edit.parts.lens.manualDistortion = 50)) },
    );
    expect([distorted.width, distorted.height]).toEqual([plain.width, plain.height]);
    expect(differing(plain.pixels, distorted.pixels)).toBeGreaterThan(plain.pixels.length / 20);

    // Two stops up inside a circle on the grey ramp; the colour patches below it are left alone.
    const masked = await openOn(
      page,
      { data, api, app },
      {
        name: 'masked.png',
        edit: editWith('masked', (edit) => {
          edit.parts.masks = [
            {
              ...newMask({ id: 'm1', name: 'Lift' }),
              adj: { exposure: 2 },
              comps: [
                {
                  id: 'c1',
                  op: 'add',
                  invert: false,
                  kind: 'radial',
                  c: { x: 0.5, y: 0.25 },
                  rx: 0.12,
                  ry: 0.18,
                  angle: 0,
                  feather: 20,
                },
              ],
            },
          ];
        }),
      },
    );
    const inside = [0.47, 0.2, 0.53, 0.3] as const;
    const outside = [0.02, 0.6, 0.14, 0.95] as const;
    expect(meanIn(masked, ...inside)).toBeGreaterThan(meanIn(plain, ...inside) + 20);
    expect(Math.abs(meanIn(masked, ...outside) - meanIn(plain, ...outside))).toBeLessThan(2);
  });

  test('says which orientation its decode applied, and a Lightroom edit lands the same whether the camera or Lightroom turned the photograph', async ({
    page,
    data,
    api,
    app,
  }) => {
    // Lightroom shows the photograph a quarter turn clockwise, cropped. Its corners are the sensor's.
    const lightroom: LightroomSource = {
      source: 'turned.xmp',
      kind: 'sidecar',
      digest: 'crs-0123456789abcdef',
      changed: false,
      settings: {
        values: {
          HasSettings: 'True',
          HasCrop: 'True',
          CropLeft: '0.1',
          CropTop: '0.2',
          CropRight: '0.5',
          CropBottom: '0.6',
          CropAngle: '0',
        },
        lists: {},
        structs: {},
        orientation: 6,
      },
    };
    const opened = async (name: string, png: Buffer, original: Partial<ResponseOf<'getFotufilmOriginal'>>) => {
      const frame = await openOn(page, { data, api, app }, { name, png, lightroom, original });
      await expect(page.getByTestId('darkroom-versions')).toHaveAttribute('data-loaded', 'lightroom:turned.xmp');
      return frame;
    };

    // Turned in Lightroom: the file's own orientation is 1, so the turn is the edit's.
    const byLightroom = await opened('lightroom-turned.png', syntheticPng(SIZE.width, SIZE.height), {
      orientation: 1,
      ...SIZE,
    });

    // Turned by the camera: the same pixels with the file's own tag at 6. The bundle says what its
    // decode did with it, as immich-render does of the same file.
    const turnedPng = syntheticPng(SIZE.width, SIZE.height, 6);
    const said = await page.evaluate(
      async ({ url, bytes }) => {
        const engine = (await import(/* @vite-ignore */ url)) as {
          openOriginal: (file: File) => Promise<unknown>;
          orientation: (image: unknown) => number;
          frameSize: (image: unknown) => { width: number; height: number };
        };
        const image = await engine.openOriginal(new File([new Uint8Array(bytes)], 'camera-turned.png'));
        return { orientation: engine.orientation(image), size: engine.frameSize(image) };
      },
      { url: '/engine/immich-engine.js', bytes: [...turnedPng] },
    );
    expect(said).toEqual({ orientation: 6, size: { width: SIZE.height, height: SIZE.width } });
    const byCamera = await opened('camera-turned.png', turnedPng, { orientation: said.orientation, ...said.size });

    // Either way the frame is the same part of the same upright photograph: 0.4 of each edge.
    for (const frame of [byLightroom, byCamera]) {
      expect(frame.width / frame.height).toBeCloseTo(SIZE.height / SIZE.width, 2);
    }
    expect([byCamera.width, byCamera.height]).toEqual([byLightroom.width, byLightroom.height]);
    expect(meanDifference(byCamera, byLightroom)).toBeLessThan(3);
  });
});
