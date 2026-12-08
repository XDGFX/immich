import { ENGINE_API_VERSION } from '#lib/engine/engine.ts';
import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import type { ResponseOf } from '#test/common/types.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import {
  PRESET_PART_NAMES,
  applyPreset,
  crsDigest,
  newEdit,
  presetPartsFrom,
  type CrsSettings,
  type Edit,
  type EngineRequest,
  type PresetParts,
} from '@immich/edit-model';
import type { AssetResponseDto } from '@immich/sdk';
import type { Page } from '@playwright/test';

// Immich fork: the presets panel and the default preset. Specs about what the photo shows load a
// stand-in engine that records each request with the name of the image it was rendered from (the
// original for the main preview). The UI runs in the dev locale, so text is located by its key.

const fakeEngine = `
  globalThis.__engine = { requests: [] };
  export const ENGINE_API_VERSION = ${ENGINE_API_VERSION};
  export const stocks = async () => [];
  export const openOriginal = async (file) => ({ name: file.name });
  export const asShotWhite = () => null;
  export const orientation = () => 1;
  export const frameSize = () => ({ width: 3000, height: 2000 });
  export const validRegion = async () => [[0, 0], [1, 0], [1, 1], [0, 1]];
  export const filmHalation = async () => ({ amount: 0, radius: 150, colour: 0 });
  export const createSession = () => ({});
  export const setCameraProfile = async () => {};
  export const render = async (session, image, request) => {
    globalThis.__engine.requests.push({ image: image.name, request });
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 3;
    return { canvas, pixels: new Uint8ClampedArray(48), width: 4, height: 3, backend: 'simd' };
  };
`;

/** The bundle's entry, with any query the dev server adds; not the editor's own src/lib/engine/. */
const ENGINE_ENTRY = /\/engine\/immich-engine\.js(\?.*)?$/;

type Recorded = { image: string; request: EngineRequest }[];
/** What `pick` reads of the last request the main preview asked for; undefined before any. */
const previewed = async <T>(page: Page, original: string, pick: (request: EngineRequest) => T) => {
  const requests = await page.evaluate(
    () => (globalThis as unknown as { __engine?: { requests: Recorded } }).__engine?.requests ?? [],
  );
  const last = requests.findLast((entry) => entry.image === original);
  return last ? pick(last.request) : undefined;
};

const useFakeEngine = (page: Page) =>
  page.route(ENGINE_ENTRY, (route) => route.fulfill({ contentType: 'text/javascript', body: fakeEngine }));

const blockEngine = (page: Page) =>
  page.route(ENGINE_ENTRY, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: "throw new Error('No engine in this test');" }),
  );

type Preset = ResponseOf<'getFotufilmPresets'>[number];

/** A whole preset: the defaults with a stock and an exposure. */
const wholeParts = (stock: string | null, exposure: number): PresetParts => {
  const edit = newEdit({ id: 'p', name: '' });
  edit.parts.film.stock = stock;
  edit.parts.light.exposure = exposure;
  return presetPartsFrom(edit);
};

/** Preset ids are UUIDs; specs name them by a key. */
const ids: Record<string, string> = {};
const idOf = (key: string) => (ids[key] ??= crypto.randomUUID());

const preset = (key: string, name: string, parts: PresetParts, isDefault = false): Preset => ({
  id: idOf(key),
  name,
  nameTyped: false,
  description: `${name}, described`,
  isDefault,
  parts: parts as Preset['parts'],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
});

/** The photo's saved, current edit. */
const saved = (): Edit => {
  const edit = newEdit({ id: 'a', name: '4 Dec 2026' });
  edit.parts.film.stock = 'velvia50';
  return edit;
};

const settings: CrsSettings = {
  values: { HasSettings: 'True', ProcessVersion: '11.0', WhiteBalance: 'As Shot', Exposure2012: '+0.50' },
  lists: {},
  structs: {},
};

const ui = (page: Page) => {
  const root = page.getByTestId('darkroom');
  const panel = page.getByTestId('darkroom-presets');
  return {
    root,
    panel,
    preset: (key: string) => panel.locator(`[data-preset="${idOf(key)}"]`),
    apply: (key: string) => panel.locator(`[data-preset="${idOf(key)}"] .apply`),
    save: root.getByRole('button', { name: 'darkroom_save', exact: true }),
    history: page.getByTestId('darkroom-history').locator('li'),
    exposure: root
      .locator('[data-panel="light"]')
      .getByRole('slider', { name: 'darkroom_control_exposure', exact: true }),
  };
};

test.describe('darkroom presets', () => {
  let photo: AssetResponseDto;

  const openEditor = async (
    page: Page,
    app: { viewer: { waitForAsset: (asset: AssetResponseDto) => Promise<void> } },
  ) => {
    await page.goto(Route.viewAsset({ id: photo.id }));
    await app.viewer.waitForAsset(photo);
    await page.keyboard.press('e');
    await expect(ui(page).root).toHaveAttribute('data-ready', 'true');
  };

  test.beforeEach(({ data }) => {
    photo = factory.asset({
      originalFileName: 'IMG_0001.JPG',
      originalPath: '/photos/2026/06/20/IMG_0001.JPG',
      width: 3000,
      height: 2000,
    });
    data.addAssets([photo]);
  });

  test.describe('on a photo with a saved edit', () => {
    const edit = saved();
    const partial = preset('partial', 'Brighter', { light: wholeParts(null, 1).light });
    const mono = preset('mono', 'Grey morning', wholeParts('hp5plus400', -0.5), true);
    const negative = preset('negative', 'Warm noon', wholeParts('portra400', 0.7));
    const slide = preset('slide', 'Clear sky', wholeParts('velvia50', 0));

    test.beforeEach(({ data }) => {
      data.setFotufilmEdits(photo.id, { ...data.getFotufilmEdits(photo.id), edits: [edit], currentId: 'a' });
      data.setFotufilmPresets([partial, mono, negative, slide]);
    });

    test('groups presets by film kind with partial presets last, and marks the default', async ({ page, app }) => {
      await blockEngine(page);
      await openEditor(page, app);
      const room = ui(page);

      await expect(room.panel.locator('section')).toHaveCount(4);
      expect(
        await room.panel.locator('section').evaluateAll((items) => items.map((item) => item.dataset.group)),
      ).toEqual(['colour-negative', 'slide', 'black-and-white', 'partial']);
      await expect(room.panel.locator('[data-default="true"]')).toHaveCount(1);
      await expect(room.preset('mono')).toHaveAttribute('data-default', 'true');
      await expect(room.preset('mono').getByTestId('darkroom-preset-default')).toBeVisible();
      await expect(room.apply('negative')).toHaveAttribute('title', negative.description);
      // A photo with a saved edit opens on it: the default preset is not applied.
      await expect(room.history).toHaveCount(1);
    });

    test('hovering a preset previews it on the photo; leaving restores the edit', async ({ page, app }) => {
      await useFakeEngine(page);
      await openEditor(page, app);
      const room = ui(page);
      const stock = () => previewed(page, photo.originalFileName, (request) => request.film.stock);
      await expect.poll(stock).toBe('velvia50');

      await room.apply('negative').hover();
      await expect.poll(stock).toBe('portra400');
      expect(await previewed(page, photo.originalFileName, (request) => request.light.exposure)).toBe(0.7);

      await room.panel.locator('section h3').first().hover();
      await expect.poll(stock).toBe('velvia50');
      await expect(room.history).toHaveCount(1);
    });

    test('clicking a preset applies it as one step; Save carries its parts and its name', async ({
      page,
      app,
      api,
    }) => {
      await blockEngine(page);
      await openEditor(page, app);
      const room = ui(page);

      await room.apply('partial').click();

      await expect(room.history).toHaveCount(2);
      await expect(room.history.last()).toHaveAttribute('data-kind', 'preset');
      await expect(room.exposure).toHaveValue('1');

      await room.save.click();
      await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
      expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
        params: { id: photo.id },
        body: {
          edit: {
            ...applyPreset(edit, partial.parts as PresetParts, { cameraProfiles: [] }),
            id: expect.any(String),
            name: 'Brighter',
          },
        },
      });
      // The film, which this partial preset leaves alone, is the edit's own.
      expect(api.saveFotufilmEdit.calls[0].body.edit.parts.film.stock).toBe('velvia50');
    });

    test('saves a preset of the chosen parts with no name, for the server to name', async ({ page, app, api }) => {
      await blockEngine(page);
      await openEditor(page, app);
      const room = ui(page);

      await room.panel.getByRole('button', { name: 'darkroom_preset_save', exact: true }).click();
      const dialog = page.getByTestId('darkroom-preset-save');
      // The form has its own Cancel: its opener steps aside.
      await expect(room.panel.getByRole('button', { name: 'darkroom_preset_save', exact: true })).toHaveCount(0);
      await dialog.getByRole('radio', { name: 'darkroom_preset_save_parts' }).check();
      // A preset holds no crop, so the checklist offers none.
      await expect(dialog.locator('[data-part="crop"]')).toHaveCount(0);
      const unticked = PRESET_PART_NAMES.filter((name) => name !== 'film' && name !== 'light');
      for (const part of unticked) {
        await dialog.locator(`[data-part="${part}"] input`).uncheck();
      }
      await dialog.getByRole('button', { name: 'darkroom_preset_save_confirm' }).click();

      await expect(dialog).toHaveCount(0);
      expect(api.createFotufilmPreset).toHaveBeenCalledWith({
        body: { parts: { film: edit.parts.film, light: edit.parts.light } },
      });
      await expect(room.panel.locator('[data-preset]')).toHaveCount(5);
    });

    test('makes another preset the default from its menu', async ({ page, app, api }) => {
      await blockEngine(page);
      await openEditor(page, app);
      const room = ui(page);

      await room.preset('slide').hover();
      await room.preset('slide').getByRole('button', { name: 'darkroom_preset_options' }).click();
      await room.preset('slide').getByRole('menuitem', { name: 'darkroom_preset_make_default' }).click();

      expect(api.updateFotufilmPreset).toHaveBeenCalledWith({
        params: { id: idOf('slide') },
        body: { isDefault: true },
      });
      await expect(room.preset('slide')).toHaveAttribute('data-default', 'true');
      await expect(room.preset('mono')).toHaveAttribute('data-default', 'false');
    });
  });

  test.describe('the default preset', () => {
    const dawn = preset('dawn', 'Dawn', wholeParts('portra400', 1.5), true);

    test('is applied to an unedited photo when it is opened, as an unsaved step undo takes back', async ({
      page,
      app,
      api,
      data,
    }) => {
      await blockEngine(page);
      data.setFotufilmPresets([preset('other', 'Other', wholeParts(null, -1)), dawn]);
      await openEditor(page, app);
      const room = ui(page);

      await expect(room.history).toHaveCount(2);
      await expect(room.history.last()).toHaveAttribute('data-kind', 'preset');
      await expect(room.exposure).toHaveValue('1.5');
      expect(api.saveFotufilmEdit.calls).toHaveLength(0);

      await room.save.click();
      await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
      expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
        params: { id: photo.id },
        body: {
          edit: {
            ...applyPreset(newEdit({ id: 'x', name: '' }), dawn.parts as PresetParts, { cameraProfiles: [] }),
            id: expect.any(String),
            name: 'Dawn',
          },
        },
      });

      await page.keyboard.press('ControlOrMeta+z');
      await expect(room.history).toHaveCount(1);
      await expect(room.exposure).toHaveValue('0');
    });

    test('is not applied to a photo with a saved edit or a Lightroom edit', async ({ page, app, data }) => {
      await blockEngine(page);
      data.setFotufilmPresets([dawn]);
      const lightroomPhoto = factory.asset({
        originalFileName: 'IMG_0002.JPG',
        originalPath: '/photos/2026/06/20/IMG_0002.JPG',
      });
      data.addAssets([lightroomPhoto]);
      data.setFotufilmEdits(photo.id, {
        ...data.getFotufilmEdits(photo.id),
        edits: [saved()],
        currentId: 'a',
      });
      data.setFotufilmEdits(lightroomPhoto.id, {
        ...data.getFotufilmEdits(lightroomPhoto.id),
        lightroom: [{ source: 'IMG_0002.xmp', kind: 'sidecar', digest: crsDigest(settings), changed: false, settings }],
      });

      await openEditor(page, app);
      const room = ui(page);
      await expect(room.history).toHaveCount(1);
      await expect(room.exposure).toHaveValue('0');

      await page.keyboard.press('Escape');
      await expect(room.root).toHaveCount(0);
      photo = lightroomPhoto;
      await openEditor(page, app);
      await expect(room.history).toHaveCount(1);
      await expect(room.exposure).toHaveValue('0.5');
    });
  });
});
