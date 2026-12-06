import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { blockEngine, lastRender, recorded, useStandInEngine } from '#test/medium/stand-in-engine.ts';
import { crsDigest, newEdit, type CrsSettings, type OriginalLens } from '@immich/edit-model';
import type { AssetResponseDto } from '@immich/sdk';
import type { Page } from '@playwright/test';

// Immich fork: the Lens panel. Most specs block the engine and check what the panel lists, shows
// and saves for what immich-render says of the original's lens; the one about what the preview
// renders loads the stand-in engine. Lenses, profiles and files are invented. The UI runs in the dev locale, so text is located by its i18n key.

const ZOOM = {
  name: 'Adobe (EXAMPLE 12-60mm F3.5-5.6)',
  file: 'EXAMPLE CAM (EXAMPLE 12-60mm F3.5-5.6) - RAW.lcp',
  digest: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  maker: 'Example',
  model: 'EXAMPLE 12-60mm F3.5-5.6',
};
const TELE = {
  name: 'Adobe (EXAMPLE 55-200mm F4-5.6 TELE)',
  file: 'EXAMPLE CAM (EXAMPLE 55-200mm F4-5.6 TELE) - RAW.lcp',
  digest: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  maker: 'Example',
  model: 'EXAMPLE 55-200mm F4-5.6 TELE',
};
const LENSFUN_ZOOM = { maker: 'Example', model: 'Example 12-60mm f/3.5-5.6' };
const DETECTED = 'EXAMPLE G 12-60/F3.5-5.6';

/** What immich-render says of a photograph taken with the 12-60. */
const lens = (overrides: Partial<OriginalLens> = {}): OriginalLens => ({
  make: 'Example',
  model: DETECTED,
  focalLength: 25,
  aperture: 5.6,
  distance: null,
  builtIn: { kind: null, chromaticAberration: false, vignetting: false },
  adobe: [
    { ...ZOOM, matches: true },
    { ...TELE, matches: false },
  ],
  lensfun: [{ ...LENSFUN_ZOOM, matches: true }],
  ...overrides,
});
const RW2 = { kind: 'rw2-distortion', chromaticAberration: false, vignetting: false } as const;

/** A Lightroom edit that records the 55-200's profile, switched on, with the distortion scale moved. */
const settings: CrsSettings = {
  values: {
    HasSettings: 'True',
    ProcessVersion: '15.4',
    WhiteBalance: 'As Shot',
    CameraProfile: 'Embedded',
    LensProfileEnable: '1',
    LensProfileSetup: 'Custom',
    LensProfileName: TELE.name,
    LensProfileFilename: TELE.file,
    LensProfileDigest: TELE.digest.toUpperCase(),
    LensProfileDistortionScale: '80',
  },
  lists: {},
  structs: {},
};
const lightroomSource = {
  source: 'FRAME_0501.xmp',
  kind: 'sidecar' as const,
  digest: crsDigest(settings),
  changed: false,
  settings,
};

const ui = (page: Page) => {
  const root = page.getByTestId('darkroom');
  const panel = root.locator('[data-panel="lens"]');
  return {
    root,
    panel,
    lens: page.getByTestId('darkroom-lens'),
    switch: panel.getByRole('switch'),
    make: page.getByTestId('darkroom-lens-make'),
    model: page.getByTestId('darkroom-lens-model'),
    models: page.getByTestId('darkroom-lens-models').getByRole('option'),
    detected: page.getByTestId('darkroom-lens-detected'),
    profile: page.getByTestId('darkroom-lens-profile'),
    profileKinds: () =>
      page
        .getByTestId('darkroom-lens-profile')
        .locator('option')
        .evaluateAll((options) => options.map((option) => (option as HTMLElement).dataset.kind)),
    builtIn: page.getByTestId('darkroom-lens-built-in'),
    slider: (key: string) => panel.getByRole('slider', { name: key, exact: true }),
    save: root.getByRole('button', { name: 'darkroom_save', exact: true }),
    status: page.getByTestId('darkroom-status'),
  };
};

test.describe('darkroom lens panel', () => {
  let photo: AssetResponseDto;

  const openEditor = async (
    page: Page,
    app: { viewer: { waitForAsset: (asset: AssetResponseDto) => Promise<void> } },
    { engine = false }: { engine?: boolean } = {},
  ) => {
    await (engine ? useStandInEngine(page) : blockEngine(page));
    await page.goto(Route.viewAsset({ id: photo.id }));
    await app.viewer.waitForAsset(photo);
    await page.keyboard.press('e');
    await expect(ui(page).root).toHaveAttribute('data-ready', 'true');
  };

  test.beforeEach(({ data }) => {
    photo = factory.asset({
      originalFileName: 'FRAME_0501.RW2',
      originalPath: '/photos/2026/06/20/FRAME_0501.RW2',
      width: 3000,
      height: 2000,
    });
    data.addAssets([photo]);
  });

  test('a raw with built-in data says "Built-in correction applied", and its Profile menu lists Built-in, then Adobe, then Lensfun', async ({
    page,
    app,
    data,
  }) => {
    data.setFotufilmOriginal(photo.id, {
      asShotWhite: null,
      cameraProfiles: [],
      lens: lens({ builtIn: RW2 }),
      problem: null,
    });
    await openEditor(page, app);
    const room = ui(page);

    await expect(room.lens).toHaveAttribute('data-built-in', 'true');
    await expect(room.lens).toHaveAttribute('data-profile', 'built-in');
    await expect(room.builtIn).toBeVisible();
    await expect(room.profile).toHaveValue('built-in');
    expect(await room.profileKinds()).toEqual(['built-in', 'adobe', 'lensfun']);
    await expect(room.switch).toHaveAccessibleName('darkroom_lens_enable');
    // This raw's built-in data corrects distortion only: the other two scales have nothing to act on.
    await expect(room.slider('darkroom_control_distortion')).toBeEnabled();
    await expect(room.slider('darkroom_control_chromatic_aberration')).toBeDisabled();
    await expect(room.slider('darkroom_control_vignetting')).toBeDisabled();
    await expect(page.getByTestId('darkroom-lens-scales-note')).toBeVisible();
  });

  test('says why a detected lens is not corrected: Lensfun has the zoom, but the photo records no focal length', async ({
    page,
    app,
    data,
  }) => {
    data.setFotufilmOriginal(photo.id, {
      asShotWhite: null,
      cameraProfiles: [],
      lens: lens({ adobe: [], focalLength: null }),
      problem: null,
    });
    await openEditor(page, app);
    const room = ui(page);

    await expect(room.detected).toHaveAttribute('data-lens', DETECTED);
    await expect(room.lens).toHaveAttribute('data-profile', 'none');
    expect(await room.profileKinds()).toEqual(['none']);
    await expect(page.getByTestId('darkroom-lens-uncorrected')).toHaveAttribute('data-reason', 'no-focal-length');
  });

  test('the preview renders the lens correction the panel shows: built-in first, then a profile once the engine has it, and built-in again with the profile off', async ({
    page,
    app,
    api,
    data,
  }) => {
    const blob = new Uint8Array([1, 2, 3, 4, 5]);
    api.on({ getFotufilmLensProfile: () => ({ body: blob, contentType: 'application/octet-stream' }) });
    data.setFotufilmOriginal(photo.id, {
      asShotWhite: null,
      cameraProfiles: [],
      lens: lens({ builtIn: RW2 }),
      problem: null,
    });
    await openEditor(page, app, { engine: true });
    const room = ui(page);
    const rendered = async () => (await lastRender(page, 'frame'))?.request.lens;

    await expect(room.builtIn).toBeVisible();
    await expect.poll(rendered).toMatchObject({ builtIn: true, profile: null });

    await room.model.click();
    await room.models.filter({ hasText: TELE.model }).getByRole('button').click();

    await expect
      .poll(rendered)
      .toMatchObject({
        enabled: true,
        builtIn: false,
        profile: { source: 'adobe', file: TELE.file, digest: TELE.digest },
      });
    // The profile's numbers came through the server and were given to the engine before a request named it.
    expect((await recorded(page)).lensProfiles).toEqual([
      [{ source: 'adobe', file: TELE.file, digest: TELE.digest }, blob.length],
    ]);

    await room.switch.click();

    await expect.poll(rendered).toMatchObject({ enabled: false, builtIn: true, profile: null });
  });

  test('the Model menu shows the detected lens beside the lens chosen; a profile picked by hand replaces built-in correction until it is switched off', async ({
    page,
    app,
    api,
    data,
  }) => {
    data.setFotufilmOriginal(photo.id, {
      asShotWhite: null,
      cameraProfiles: [],
      lens: lens({ builtIn: RW2 }),
      problem: null,
    });
    await openEditor(page, app);
    const room = ui(page);
    await expect(room.detected).toHaveAttribute('data-lens', DETECTED);
    await expect(room.model).toHaveAttribute('data-model', ZOOM.model);
    await expect(room.make).toHaveValue('Example');

    await room.model.click();
    await expect(room.models.and(page.locator('[data-detected="true"]'))).toHaveCount(2);
    await room.models.filter({ hasText: TELE.model }).getByRole('button').click();

    await expect(room.model).toHaveAttribute('data-model', TELE.model);
    await expect(room.detected).toHaveAttribute('data-lens', DETECTED);
    await expect(room.lens).toHaveAttribute('data-profile', `adobe:${TELE.digest}`);
    await expect(room.lens).toHaveAttribute('data-built-in', 'false');
    await expect(room.builtIn).toHaveCount(0);
    expect(await room.profileKinds()).toEqual(['built-in', 'adobe', 'adobe', 'lensfun']);

    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: {
        edit: expect.objectContaining({
          parts: expect.objectContaining({
            lens: expect.objectContaining({
              enabled: true,
              builtIn: true,
              profileSource: 'adobe',
              profileFile: TELE.file,
              profileDigest: TELE.digest,
            }),
          }),
        }),
      },
    });

    await room.switch.click();
    await expect(room.switch).toHaveAttribute('aria-checked', 'false');
    await expect(room.lens).toHaveAttribute('data-profile', `adobe:${TELE.digest}`);
    await expect(room.builtIn).toBeVisible();
  });

  test('with no profiles folder, a raw without built-in data takes Lensfun, and its manual sliders work with the profile off', async ({
    page,
    app,
    data,
  }) => {
    data.setFotufilmOriginal(photo.id, {
      asShotWhite: null,
      cameraProfiles: [],
      lens: lens({ adobe: [] }),
      problem: null,
    });
    await openEditor(page, app);
    const room = ui(page);

    await expect(room.lens).toHaveAttribute('data-profile', `lensfun:${LENSFUN_ZOOM.maker}|${LENSFUN_ZOOM.model}`);
    expect(await room.profileKinds()).toEqual(['none', 'lensfun']);
    await expect(room.builtIn).toHaveCount(0);
    await expect(room.slider('darkroom_control_distortion')).toBeEnabled();

    await room.switch.click();
    await expect(room.slider('darkroom_control_distortion')).toBeDisabled();
    await expect(room.slider('darkroom_control_manual_distortion')).toBeEnabled();
    await expect(room.slider('darkroom_control_vignette_amount')).toBeEnabled();
  });

  test('a new edit that is nothing but the automatic lens choice is saved as Camera original', async ({
    page,
    app,
    api,
    data,
  }) => {
    data.setFotufilmOriginal(photo.id, {
      asShotWhite: null,
      cameraProfiles: [],
      lens: lens({ builtIn: RW2 }),
      problem: null,
    });
    await openEditor(page, app);
    const room = ui(page);
    await expect(room.lens).toHaveAttribute('data-built-in', 'true');

    await room.save.click();

    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: { edit: expect.objectContaining({ parts: newEdit({ id: 'x', name: '' }).parts }) },
    });
  });

  test('a Lightroom edit keeps its recorded profile though it is for another lens, with no flag; without the profile it takes the automatic choice, flagged approximated', async ({
    page,
    app,
    data,
  }) => {
    data.setFotufilmEdits(photo.id, { ...data.getFotufilmEdits(photo.id), lightroom: [lightroomSource] });
    data.setFotufilmOriginal(photo.id, { asShotWhite: null, cameraProfiles: [], lens: lens(), problem: null });
    await openEditor(page, app);
    const room = ui(page);

    await expect(room.lens).toHaveAttribute('data-profile', `adobe:${TELE.digest}`);
    await expect(room.model).toHaveAttribute('data-model', TELE.model);
    await expect(room.detected).toHaveAttribute('data-lens', DETECTED);
    await expect(room.slider('darkroom_control_distortion')).toHaveValue('80');
    await expect(room.status).toHaveCount(0);

    // The same edit on a server with no profiles folder.
    data.setFotufilmOriginal(photo.id, {
      asShotWhite: null,
      cameraProfiles: [],
      lens: lens({ adobe: [] }),
      problem: null,
    });
    await page.keyboard.press('Escape');
    await expect(room.root).toHaveCount(0);
    await page.keyboard.press('e');
    await expect(room.root).toHaveAttribute('data-ready', 'true');

    await expect(room.lens).toHaveAttribute('data-profile', `lensfun:${LENSFUN_ZOOM.maker}|${LENSFUN_ZOOM.model}`);
    await room.status.click();
    const rows = page.getByTestId('darkroom-import-flags').locator('li');
    expect(await rows.evaluateAll((items) => items.map((item) => [item.dataset.kind, item.dataset.code]))).toEqual([
      ['approximated', 'lens-profile-unavailable'],
      ['approximated', 'slider'],
    ]);
  });
});
