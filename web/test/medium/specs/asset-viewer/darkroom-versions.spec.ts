import { ENGINE_API_VERSION } from '#lib/engine/engine.ts';
import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { crsDigest, importLightroom, newEdit, type CrsSettings, type Edit } from '@immich/edit-model';
import type { AssetResponseDto } from '@immich/sdk';
import type { Page } from '@playwright/test';

// Immich fork: the darkroom's versions, status popover and camera profile. Most specs block the
// engine, so they check what the editor loads, saves and says; those about what the preview renders
// load a stand-in engine (fakeEngine) that records every request it is asked to render. The UI runs
// in the dev locale, so text is located by its i18n key.

/** A Lightroom edit: a VSCO profile (approximated as Adobe Standard), moved sliders and a transform (dropped). */
const settings: CrsSettings = {
  values: {
    HasSettings: 'True',
    ProcessVersion: '11.0',
    CameraProfile: 'Kodak Gold 100 - N',
    WhiteBalance: 'As Shot',
    Exposure2012: '+0.50',
    Highlights2012: '-40',
    Texture: '+20',
    PerspectiveVertical: '+12',
  },
  lists: {},
  structs: {},
};
const digest = crsDigest(settings);
const lightroomSource = (changed = false, crs = settings) => ({
  source: 'DSC_0001.xmp',
  kind: 'sidecar' as const,
  digest: crsDigest(crs),
  changed,
  settings: crs,
});

/** A saved edit, made on process version 1. */
const saved = (id: string, name: string, exposure: number): Edit => {
  const edit = newEdit({ id, name });
  edit.parts.light.exposure = exposure;
  edit.processVersion = 1;
  return edit;
};

const defaults = newEdit({ id: 'x', name: '' }).parts;

/**
A stand-in for the browser engine bundle: it renders nothing but records each request it is given
(window.__engine.requests) and each camera profile (window.__engine.profiles).
*/
const fakeEngine = (version: number) => `
  globalThis.__engine = { requests: [], profiles: [] };
  export const ENGINE_API_VERSION = ${version};
  export const stocks = async () => [];
  export const openOriginal = async () => ({});
  export const asShotWhite = () => null;
  export const createSession = () => ({});
  export const frameSize = () => ({ width: 3000, height: 2000 });
  export const filmHalation = async () => ({ amount: 0, radius: 150, colour: 0 });
  export const setCameraProfile = async (image, name, bytes) => { globalThis.__engine.profiles.push([name, bytes.length]); };
  export const render = async (session, image, request) => {
    globalThis.__engine.requests.push(request);
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 3;
    return { canvas, pixels: new Uint8ClampedArray(48), width: 4, height: 3, backend: 'simd' };
  };
`;

type Recorded = { requests: { processVersion: number; cameraProfile?: string }[]; profiles: [string, number][] };
const recorded = (page: Page) => page.evaluate(() => (globalThis as unknown as { __engine: Recorded }).__engine);
/** The last request the stand-in engine was asked to render. */
const lastProcessVersion = async (page: Page) => {
  const { requests } = await recorded(page);
  return requests.at(-1)?.processVersion;
};
const lastProfile = async (page: Page) => {
  const { requests } = await recorded(page);
  return requests.at(-1)?.cameraProfile;
};

const ui = (page: Page) => {
  const root = page.getByTestId('darkroom');
  const versions = page.getByTestId('darkroom-versions');
  return {
    root,
    versions,
    entry: (key: string) => page.locator(`[role="menuitemradio"][data-entry="${key}"]`),
    entries: page.locator('[role="menuitemradio"]'),
    save: root.getByRole('button', { name: 'darkroom_save', exact: true }),
    status: page.getByTestId('darkroom-status'),
    sections: page.getByTestId('darkroom-status-popover').locator('section'),
    profile: page.getByTestId('darkroom-camera-profile'),
    preview: page.getByTestId('darkroom-preview'),
    slider: (panel: string, key: string) =>
      root.locator(`[data-panel="${panel}"]`).getByRole('slider', { name: key, exact: true }),
  };
};

const slide = async (slider: ReturnType<ReturnType<typeof ui>['slider']>, value: number) => {
  await slider.evaluate((input: HTMLInputElement, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
};

const blockEngine = (page: Page) =>
  page.route('**/engine/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: "throw new Error('No engine in this test');" }),
  );

const useFakeEngine = (page: Page) =>
  page.route('**/engine/immich-engine.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: fakeEngine(ENGINE_API_VERSION) }),
  );

test.describe('darkroom versions', () => {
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

  const reopen = async (page: Page) => {
    await page.keyboard.press('Escape');
    await expect(ui(page).root).toHaveCount(0);
    await page.keyboard.press('e');
    await expect(ui(page).root).toHaveAttribute('data-ready', 'true');
  };

  test.beforeEach(({ data }) => {
    photo = factory.asset({
      originalFileName: 'DSC_0001.NEF',
      originalPath: '/photos/2026/06/20/DSC_0001.NEF',
      width: 3000,
      height: 2000,
    });
    data.addAssets([photo]);
  });

  test('lists Camera original, the Lightroom edit and the saved edits; picking one loads it and only Save makes it current', async ({
    page,
    app,
    api,
    data,
  }) => {
    await blockEngine(page);
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [saved('a', 'Portra 400 · 4 Dec 2026', 0.5), saved('b', '5 Dec 2026', 1)],
      currentId: 'a',
      lightroom: [lightroomSource()],
    });
    await openEditor(page, app);
    const room = ui(page);
    await expect(room.versions).toHaveAttribute('data-loaded', 'saved:a');

    await room.versions.click();
    expect(await room.entries.evaluateAll((items) => items.map((item) => item.dataset.entry))).toEqual([
      'original',
      'lightroom:DSC_0001.xmp',
      'saved:b',
      'saved:a',
    ]);
    await expect(room.entry('saved:a')).toHaveAttribute('data-current', 'true');

    await room.entry('saved:b').click();
    await expect(room.versions).toHaveAttribute('data-loaded', 'saved:b');
    await expect(room.slider('light', 'darkroom_control_exposure')).toHaveValue('1');

    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    // b, saved unchanged, is made current as it is: no copy.
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: { edit: saved('b', '5 Dec 2026', 1) },
    });
    expect(data.getFotufilmEdits(photo.id)).toMatchObject({ edits: [{ id: 'a' }, { id: 'b' }], currentId: 'b' });
  });

  test('a session changes only an edit it created; saving after reopening adds one; an earlier edit is never changed in place', async ({
    page,
    app,
    api,
    data,
  }) => {
    await blockEngine(page);
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [saved('a', 'Portra 400 · 4 Dec 2026', 0.5)],
      currentId: 'a',
    });
    await openEditor(page, app);
    const room = ui(page);
    const exposure = () => room.slider('light', 'darkroom_control_exposure');

    // Saved unchanged first: a is made current, and stays an edit of an earlier session.
    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: { edit: saved('a', 'Portra 400 · 4 Dec 2026', 0.5) },
    });

    await slide(exposure(), 1);
    await room.save.click();
    await expect.poll(() => data.getFotufilmEdits(photo.id).edits.length).toBe(2);
    const created = data.getFotufilmEdits(photo.id).edits[1];
    expect(created.id).not.toBe('a');
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: {
        edit: expect.objectContaining({
          id: created.id,
          parts: expect.objectContaining({ light: expect.objectContaining({ exposure: 1 }) }),
        }),
      },
    });

    await slide(exposure(), 1.5);
    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(3);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: {
        edit: expect.objectContaining({
          id: created.id,
          name: created.name,
          parts: expect.objectContaining({ light: expect.objectContaining({ exposure: 1.5 }) }),
        }),
      },
    });

    await reopen(page);
    await slide(exposure(), 2);
    await room.save.click();
    await expect.poll(() => data.getFotufilmEdits(photo.id).edits.length).toBe(3);
    const later = data.getFotufilmEdits(photo.id).edits[2];
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: {
        edit: expect.objectContaining({
          id: later.id,
          parts: expect.objectContaining({ light: expect.objectContaining({ exposure: 2 }) }),
        }),
      },
    });
    expect(data.getFotufilmEdits(photo.id).edits.map((edit) => [edit.id, edit.parts.light.exposure])).toEqual([
      ['a', 0.5],
      [created.id, 1.5],
      [later.id, 2],
    ]);
  });

  test('revert and restore add an edit and keep every edit saved before, including the one this session saved', async ({
    page,
    app,
    api,
    data,
  }) => {
    await blockEngine(page);
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [saved('a', '4 Dec 2026', 0.5)],
      currentId: 'a',
      lightroom: [lightroomSource()],
    });
    await openEditor(page, app);
    const room = ui(page);

    await slide(room.slider('light', 'darkroom_control_exposure'), 1.2);
    await room.save.click();
    await expect.poll(() => data.getFotufilmEdits(photo.id).edits.length).toBe(2);
    const tweaked = data.getFotufilmEdits(photo.id).edits[1];
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: { edit: expect.objectContaining({ id: tweaked.id }) },
    });

    await room.versions.click();
    await room.entry('original').click();
    await room.save.click();
    await expect.poll(() => data.getFotufilmEdits(photo.id).edits.length).toBe(3);
    const reverted = data.getFotufilmEdits(photo.id).edits[2];
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: { edit: expect.objectContaining({ id: reverted.id, importedFrom: null, parts: defaults }) },
    });

    await room.versions.click();
    await room.entry('lightroom:DSC_0001.xmp').click();
    await room.save.click();
    await expect.poll(() => data.getFotufilmEdits(photo.id).edits.length).toBe(4);
    const restored = data.getFotufilmEdits(photo.id).edits[3];
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: {
        edit: expect.objectContaining({
          id: restored.id,
          importedFrom: digest,
          parts: expect.objectContaining({
            cameraProfile: { name: 'Adobe Standard' },
            light: expect.objectContaining({ exposure: 0.5, highlights: -40 }),
          }),
        }),
      },
    });
    expect(data.getFotufilmEdits(photo.id).edits.map((edit) => edit.parts.light.exposure)).toEqual([0.5, 1.2, 0, 0.5]);
  });

  test('picking another version keeps unsaved changes one undo away', async ({ page, app, data }) => {
    await blockEngine(page);
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [saved('a', '4 Dec 2026', 0.5), saved('b', '5 Dec 2026', 1)],
      currentId: 'a',
    });
    await openEditor(page, app);
    const room = ui(page);
    await slide(room.slider('light', 'darkroom_control_exposure'), 1.7);

    await room.versions.click();
    await room.entry('saved:b').click();
    await expect(room.slider('light', 'darkroom_control_exposure')).toHaveValue('1');
    await page.keyboard.press('ControlOrMeta+z');

    await expect(room.versions).toHaveAttribute('data-loaded', 'saved:a');
    await expect(room.slider('light', 'darkroom_control_exposure')).toHaveValue('1.7');
  });

  test('renames a saved edit', async ({ page, app, api, data }) => {
    await blockEngine(page);
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [saved('a', '4 Dec 2026', 0.5)],
      currentId: 'a',
    });
    await openEditor(page, app);
    const room = ui(page);

    await room.versions.click();
    await page.locator('[data-rename="a"]').click();
    const name = page.getByRole('textbox', { name: 'darkroom_version_name' });
    await name.fill('Warm print');
    await name.press('Enter');

    await expect.poll(() => api.renameFotufilmEdit.calls.length).toBe(1);
    expect(api.renameFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id, editId: 'a' },
      body: { name: 'Warm print' },
    });
    await expect(room.versions).toContainText('Warm print');
  });

  test('marks a Lightroom edit changed since it was seen, and picking it clears the mark', async ({
    page,
    app,
    api,
    data,
  }) => {
    await blockEngine(page);
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [{ ...saved('a', '4 Dec 2026', 0.5), importedFrom: 'crs-0000000000000000' }],
      currentId: 'a',
      lightroom: [lightroomSource(true)],
    });
    await openEditor(page, app);
    const room = ui(page);
    await expect(page.getByTestId('darkroom-versions-new')).toBeVisible();

    await room.versions.click();
    await expect(page.getByTestId('darkroom-version-new')).toBeVisible();
    await room.entry('lightroom:DSC_0001.xmp').click();

    await expect.poll(() => api.seeFotufilmLightroomEdit.calls.length).toBe(1);
    expect(api.seeFotufilmLightroomEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: { source: 'DSC_0001.xmp' },
    });
    await expect(page.getByTestId('darkroom-versions-new')).toHaveCount(0);
    await expect(room.versions).toHaveAttribute('data-loaded', 'lightroom:DSC_0001.xmp');
  });

  test('the status popover lists what is wrong, most pressing first, and the import flags approximated before dropped', async ({
    page,
    app,
    data,
  }) => {
    await blockEngine(page);
    const edit = { ...saved('a', '4 Dec 2026', 0.5), importedFrom: digest };
    edit.parts.cameraProfile.name = 'Adobe Standard';
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [edit],
      currentId: 'a',
      processVersion: 2,
      unreadableReason: 'The sidecar is not well-formed XML',
      renderFailure: { code: 'render-failed', message: 'render-failed in this test' },
      lightroom: [lightroomSource()],
    });
    await openEditor(page, app);
    const room = ui(page);

    await room.status.click();

    expect(await room.sections.evaluateAll((sections) => sections.map((section) => section.dataset.section))).toEqual([
      'unreadable',
      'render-failure',
      'process',
      'profile',
      'import',
    ]);
    const rows = page.getByTestId('darkroom-import-flags').locator('li');
    expect(await rows.evaluateAll((items) => items.map((item) => [item.dataset.kind, item.dataset.code]))).toEqual([
      ['approximated', 'profile-vsco'],
      ['approximated', 'slider'],
      ['approximated', 'slider'],
      ['approximated', 'develop'],
      ['dropped', 'not-yet'],
    ]);
  });

  test('says when an imported edit came from a Lightroom edit that has changed since', async ({ page, app, data }) => {
    await blockEngine(page);
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [{ ...saved('a', '4 Dec 2026', 0.5), importedFrom: 'crs-0000000000000000' }],
      currentId: 'a',
      lightroom: [lightroomSource()],
    });
    await openEditor(page, app);

    await ui(page).status.click();

    await expect(page.getByTestId('darkroom-import-stale')).toBeVisible();
  });

  test('holding compares on the current process, and Update saves the saved edit on it as a new one, keeping the old', async ({
    page,
    app,
    api,
    data,
  }) => {
    // A synthetic process version 2: the server says which process is current.
    await useFakeEngine(page);
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [saved('old', 'Portra 400 · 4 Dec 2026', 0.5)],
      currentId: 'old',
      processVersion: 2,
    });
    await openEditor(page, app);
    const room = ui(page);
    await expect(room.preview).toHaveAttribute('data-engine', 'ready');
    await expect.poll(() => lastProcessVersion(page)).toBe(1);
    // An unsaved change, which the update must not carry.
    await slide(room.slider('light', 'darkroom_control_exposure'), 2);
    await room.status.click();

    const hold = page.getByTestId('darkroom-process-hold');
    await hold.hover();
    await page.mouse.down();
    await expect.poll(() => lastProcessVersion(page)).toBe(2);
    await page.mouse.up();
    await expect.poll(() => lastProcessVersion(page)).toBe(1);
    expect(api.saveFotufilmEdit.calls).toHaveLength(0);

    await page.getByTestId('darkroom-process-update').click();
    await expect.poll(() => data.getFotufilmEdits(photo.id).edits.length).toBe(2);
    const updated = data.getFotufilmEdits(photo.id).edits[1];
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: { edit: { ...saved(updated.id, updated.name, 0.5), processVersion: 2 } },
    });
    expect(updated.name).not.toBe('Portra 400 · 4 Dec 2026');
    expect(data.getFotufilmEdits(photo.id).edits.map((edit) => [edit.id, edit.processVersion])).toEqual([
      ['old', 1],
      [updated.id, 2],
    ]);
  });
});

test.describe('darkroom camera profile', () => {
  let photo: AssetResponseDto;

  test.beforeEach(({ data }) => {
    photo = factory.asset({ originalFileName: 'DSC_0002.NEF', originalPath: '/photos/2026/06/20/DSC_0002.NEF' });
    data.addAssets([photo]);
  });

  const openEditor = async (
    page: Page,
    app: { viewer: { waitForAsset: (asset: AssetResponseDto) => Promise<void> } },
  ) => {
    await page.goto(Route.viewAsset({ id: photo.id }));
    await app.viewer.waitForAsset(photo);
    await page.keyboard.press('e');
    await expect(ui(page).root).toHaveAttribute('data-ready', 'true');
  };

  test('an original with only a Lightroom edit opens showing it; with no profiles folder its Adobe Standard is flagged approximated', async ({
    page,
    app,
    data,
  }) => {
    await blockEngine(page);
    data.setFotufilmEdits(photo.id, { ...data.getFotufilmEdits(photo.id), lightroom: [lightroomSource()] });
    await openEditor(page, app);
    const room = ui(page);

    await expect(room.versions).toHaveAttribute('data-loaded', 'lightroom:DSC_0001.xmp');
    await expect(room.slider('light', 'darkroom_control_highlights')).toHaveValue('-40');
    await expect(room.profile).toHaveAttribute('data-profile', 'Adobe Standard');
    await expect(room.profile).toHaveAttribute('data-fallback', 'true');
    await room.status.click();
    const fallback = page.getByTestId('darkroom-profile-fallback');
    await expect(fallback).toHaveAttribute('data-kind', 'approximated');
    await expect(fallback.locator('[data-reason]')).toHaveAttribute('data-reason', 'unavailable');
  });

  test('gives the engine the profile through the server and renders with it', async ({ page, app, data, api }) => {
    await useFakeEngine(page);
    const blob = new Uint8Array([1, 2, 3, 4, 5, 6, 7]);
    api.on({ getFotufilmCameraProfile: () => ({ body: blob, contentType: 'application/octet-stream' }) });
    data.setFotufilmOriginal(photo.id, { asShotWhite: null, cameraProfiles: ['Adobe Standard'], problem: null });
    data.setFotufilmEdits(photo.id, { ...data.getFotufilmEdits(photo.id), lightroom: [lightroomSource()] });
    await openEditor(page, app);
    const room = ui(page);

    await expect(room.preview).toHaveAttribute('data-profile', 'Adobe Standard');
    const { profiles } = await recorded(page);
    expect(profiles).toEqual([['Adobe Standard', 7]]);
    await expect.poll(() => lastProfile(page)).toBe('Adobe Standard');
    await expect(room.profile).toHaveAttribute('data-fallback', 'false');
  });

  test('offers Camera default and the profiles immich-render has, and saves the one picked', async ({
    page,
    app,
    api,
    data,
  }) => {
    await blockEngine(page);
    data.setFotufilmOriginal(photo.id, {
      asShotWhite: { x: 0.3457, y: 0.3585 },
      cameraProfiles: ['Adobe Standard', 'Adobe Color'],
      problem: null,
    });
    await openEditor(page, app);
    const room = ui(page);
    const select = room.profile.locator('select');

    expect(await select.locator('option').evaluateAll((options) => options.map((option) => option.value))).toEqual([
      '',
      'Adobe Standard',
      'Adobe Color',
    ]);
    await select.selectOption('Adobe Color');
    await expect(room.profile).toHaveAttribute('data-fallback', 'false');
    await room.save.click();

    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: {
        edit: expect.objectContaining({
          parts: expect.objectContaining({ cameraProfile: { name: 'Adobe Color' } }),
        }),
      },
    });
    await expect(page.getByTestId('darkroom-history').locator('[data-kind="profile"]')).toHaveCount(1);
  });

  test("waits for the photo's as-shot white before saving a Lightroom edit that needs it, then converts its white balance", async ({
    page,
    app,
    api,
    data,
  }) => {
    await blockEngine(page);
    const custom: CrsSettings = {
      values: {
        HasSettings: 'True',
        CameraProfile: 'Adobe Standard',
        WhiteBalance: 'Custom',
        Temperature: '3500',
        Tint: '+15',
      },
      lists: {},
      structs: {},
    };
    const asShotWhite = { x: 0.44757, y: 0.40745 };
    let answer: () => void = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    api.on({
      getFotufilmOriginal: async () => {
        await answered;
        return { json: { asShotWhite, cameraProfiles: [], problem: null } };
      },
    });
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      lightroom: [lightroomSource(false, custom)],
    });
    await openEditor(page, app);
    const room = ui(page);

    await expect(page.getByTestId('darkroom-waiting-white')).toBeVisible();
    await expect(room.save).toBeDisabled();

    answer();
    await expect(page.getByTestId('darkroom-waiting-white')).toHaveCount(0);
    const expected = importLightroom(custom, { raw: true, asShotWhite }).parts.light;
    await expect(room.slider('light', 'darkroom_control_temperature')).toHaveValue(String(expected.temperature));
    await room.save.click();

    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: {
        edit: expect.objectContaining({
          parts: expect.objectContaining({
            light: expect.objectContaining({ temperature: expected.temperature, tint: expected.tint }),
          }),
        }),
      },
    });
  });
});
