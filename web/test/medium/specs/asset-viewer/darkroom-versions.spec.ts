import { Route } from '#lib/route.ts';
import type { Spy } from '#test/common/expectations.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { crsDigest, newEdit, type CrsSettings, type Edit } from '@immich/edit-model';
import type { AssetResponseDto } from '@immich/sdk';
import type { Page } from '@playwright/test';

// Immich fork: the darkroom's versions, status popover and camera profile. The engine is blocked, so
// these check what the editor loads, saves and says, not pixels. The UI runs in the dev locale, so
// text is located by its i18n key.

/** A Lightroom edit: a VSCO profile (approximated as Adobe Standard), moved sliders and texture (dropped). */
const settings: CrsSettings = {
  values: {
    HasSettings: 'True',
    ProcessVersion: '11.0',
    CameraProfile: 'Kodak Gold 100 - N',
    WhiteBalance: 'As Shot',
    Exposure2012: '+0.50',
    Highlights2012: '-40',
    Texture: '+20',
  },
  lists: {},
  structs: {},
};
const digest = crsDigest(settings);
const lightroomSource = (changed = false) => ({
  source: 'DSC_0001.xmp',
  kind: 'sidecar' as const,
  digest,
  changed,
  settings,
});

/** A saved edit, made on process version 1. */
const saved = (id: string, name: string, exposure: number): Edit => {
  const edit = newEdit({ id, name });
  edit.parts.light.exposure = exposure;
  edit.processVersion = 1;
  return edit;
};

const withProfile = (edit: Edit): Edit => {
  edit.parts.cameraProfile.name = 'Adobe Standard';
  return edit;
};

const ui = (page: Page) => {
  const root = page.getByTestId('darkroom');
  const versions = page.getByTestId('darkroom-versions');
  return {
    root,
    versions,
    menu: page.getByRole('menu', { name: 'darkroom_versions' }),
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

  /** The edit of the n-th save, asserted as the save it was. */
  const savedEdit = (api: { saveFotufilmEdit: Spy<unknown> }, index: number) => {
    const call = api.saveFotufilmEdit.calls[index] as { params: { id: string }; body: { edit: Edit } };
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({ params: { id: photo.id }, body: { edit: call.body.edit } });
    return call.body.edit;
  };

  test.beforeEach(async ({ page, data }) => {
    await page.route('**/engine/**', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: "throw new Error('No engine in this test');" }),
    );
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
    expect(api.saveFotufilmEdit.calls).toHaveLength(0);

    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    // Saved unchanged, b is made current as it is: no copy.
    expect(savedEdit(api, 0)).toMatchObject({ id: 'b', name: '5 Dec 2026' });
    await room.versions.click();
    await expect(room.entry('saved:b')).toHaveAttribute('data-current', 'true');
    await expect(room.entries).toHaveCount(4);
  });

  test('saving again in a session changes that edit; saving after reopening adds one', async ({
    page,
    app,
    api,
    data,
  }) => {
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [saved('a', 'Portra 400 · 4 Dec 2026', 0.5)],
      currentId: 'a',
    });
    await openEditor(page, app);
    const room = ui(page);
    const exposure = room.slider('light', 'darkroom_control_exposure');

    await slide(exposure, 1);
    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    await slide(exposure, 1.5);
    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(2);

    const first = savedEdit(api, 0);
    expect(first.id).not.toBe('a');
    expect(savedEdit(api, 1)).toMatchObject({ id: first.id, name: first.name });
    expect(savedEdit(api, 1).parts.light.exposure).toBe(1.5);

    await reopen(page);
    await slide(room.slider('light', 'darkroom_control_exposure'), 2);
    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(3);
    expect(savedEdit(api, 2).id).not.toBe(first.id);
    expect(data.getFotufilmEdits(photo.id).edits.map((edit) => edit.id)).toEqual(['a', first.id, savedEdit(api, 2).id]);
  });

  test('renames a saved edit', async ({ page, app, api, data }) => {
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

  test('revert is picking Camera original and saving; restore is picking the Lightroom edit and saving', async ({
    page,
    app,
    api,
    data,
  }) => {
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [saved('a', '4 Dec 2026', 0.5)],
      currentId: 'a',
      lightroom: [lightroomSource()],
    });
    await openEditor(page, app);
    const room = ui(page);

    await room.versions.click();
    await room.entry('original').click();
    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(savedEdit(api, 0)).toMatchObject({ importedFrom: null, parts: newEdit({ id: 'x', name: '' }).parts });

    await room.versions.click();
    await room.entry('lightroom:DSC_0001.xmp').click();
    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(2);
    const restored = savedEdit(api, 1);
    expect(restored.importedFrom).toBe(digest);
    expect(restored.parts.cameraProfile.name).toBe('Adobe Standard');
    expect(restored.parts.light).toMatchObject({ exposure: 0.5, highlights: -40 });
  });

  test('marks a Lightroom edit changed since it was seen, and picking it clears the mark', async ({
    page,
    app,
    api,
    data,
  }) => {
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
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [{ ...withProfile(saved('a', '4 Dec 2026', 0.5)), importedFrom: digest, processVersion: 1 }],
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
    const flags = page.getByTestId('darkroom-import-flags').locator('li');
    expect(await flags.evaluateAll((items) => items.map((item) => [item.dataset.kind, item.dataset.setting]))).toEqual([
      ['approximated', 'CameraProfile'],
      ['approximated', 'Exposure2012'],
      ['approximated', 'Highlights2012'],
      ['dropped', 'Texture'],
    ]);
  });

  test('updates an edit on an old process: holding compares on the new process, Update saves a copy and keeps the old', async ({
    page,
    app,
    api,
    data,
  }) => {
    // A synthetic process version 2: the server says which process is current.
    data.setFotufilmEdits(photo.id, {
      ...data.getFotufilmEdits(photo.id),
      edits: [saved('old', 'Portra 400 · 4 Dec 2026', 0.5)],
      currentId: 'old',
      processVersion: 2,
    });
    await openEditor(page, app);
    const room = ui(page);
    await room.status.click();
    await expect(page.getByTestId('darkroom-process')).toBeVisible();

    const hold = page.getByTestId('darkroom-process-hold');
    await hold.hover();
    await page.mouse.down();
    await expect(room.preview).toHaveAttribute('data-process-preview', '2');
    await page.mouse.up();
    await expect(room.preview).toHaveAttribute('data-process-preview', '');
    expect(api.saveFotufilmEdit.calls).toHaveLength(0);

    await page.getByTestId('darkroom-process-update').click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    const updated = savedEdit(api, 0);
    expect(updated).toMatchObject({ processVersion: 2, name: 'Portra 400 · 4 Dec 2026' });
    expect(updated.id).not.toBe('old');
    expect(updated.parts).toEqual(saved('old', '', 0.5).parts);
    expect(data.getFotufilmEdits(photo.id).edits.map((edit) => [edit.id, edit.processVersion])).toEqual([
      ['old', 1],
      [updated.id, 2],
    ]);
    await expect(room.status).toHaveCount(0);
  });
});

test.describe('darkroom camera profile', () => {
  let photo: AssetResponseDto;

  test.beforeEach(async ({ page, data }) => {
    await page.route('**/engine/**', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: "throw new Error('No engine in this test');" }),
    );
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

  test('offers Camera default and the profiles immich-render has, and saves the one picked', async ({
    page,
    app,
    api,
    data,
  }) => {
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
});
