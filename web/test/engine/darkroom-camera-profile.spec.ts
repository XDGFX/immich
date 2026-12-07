// Immich fork: an original with only a Lightroom edit, opened with the real engine (version-3 bundle in
// static/engine), with and without Adobe's camera profiles. Run with `pnpm --dir web run test:engine`.
//
// Needs, none of it in git: a raw from the fixtures directory ($IMMICH_ENGINE_FIXTURES, default
// ~/.cache/immich-engine-fixtures, `originals/d3200.nef`), and an immich-render at
// $IMMICH_RENDER_TEST_URL that mounts that directory at $IMMICH_RENDER_TEST_ORIGINALS (default
// /photos) and this Mac's Camera Raw folder as its profiles folder. The profile is fetched from that
// container as the server would pass it through; the rest of the API is the medium suite's mock.
// Each check fails, rather than skips, when something it needs is missing.
import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import type { Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const bundle = new URL('../../static/engine/immich-engine.js', import.meta.url);
const fixtures = process.env.IMMICH_ENGINE_FIXTURES || join(homedir(), '.cache', 'immich-engine-fixtures');
const RAW = 'originals/d3200.nef';
const renderUrl = process.env.IMMICH_RENDER_TEST_URL;
const renderOriginals = process.env.IMMICH_RENDER_TEST_ORIGINALS ?? '/photos';

/** A Lightroom edit as Cal's sidecars hold them: Adobe Standard, exposure and highlights moved. */
const lightroom = {
  source: 'DSC_0001.xmp',
  kind: 'sidecar' as const,
  digest: 'crs-0123456789abcdef',
  changed: false,
  settings: {
    values: {
      HasSettings: 'True',
      ProcessVersion: '11.0',
      CameraProfile: 'Adobe Standard',
      WhiteBalance: 'As Shot',
      Exposure2012: '+0.30',
      Highlights2012: '-30',
    },
    lists: {},
    structs: {},
  },
};

const preview = (page: Page) => page.getByTestId('darkroom-preview');

/** The after view's pixels once the preview has drawn past `after` frames and stopped drawing. */
const settledPixels = async (page: Page, after = 0) => {
  await expect
    .poll(async () => Number(await preview(page).getAttribute('data-frames')), { timeout: 300_000 })
    .toBeGreaterThan(after);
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
    // Drawn into a 2D canvas: the preview's may be a GPU canvas, which has no 2D context.
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext('2d')!;
    context.drawImage(canvas, 0, 0);
    return [...context.getImageData(0, 0, copy.width, copy.height).data];
  });
  return { frames, pixels };
};

const differing = (a: number[], b: number[]) => a.filter((value, index) => value !== b[index]).length;

type Fixtures = Pick<Parameters<Parameters<typeof test>[1]>[0], 'data' | 'api' | 'app'>;

const needs = ({ container }: { container: boolean }) => {
  expect(existsSync(bundle), `No engine bundle at ${bundle.pathname}: copy or build static/engine`).toBe(true);
  expect(existsSync(join(fixtures, RAW)), `No ${RAW} in ${fixtures}: fetch the fixtures`).toBe(true);
  if (container) {
    expect(renderUrl, 'Set IMMICH_RENDER_TEST_URL to an immich-render with the profiles folder mounted').toBeTruthy();
  }
};

/** The container's own description of the raw, and its Adobe Standard, as the server passes them on. */
const fromContainer = async () => {
  const path = `${renderOriginals}/${RAW}`;
  const original = await fetch(`${renderUrl}/original?path=${encodeURIComponent(path)}`);
  expect(original.status, `immich-render could not describe ${path}`).toBe(200);
  const info = (await original.json()) as { asShotWhite: { x: number; y: number } | null; cameraProfiles?: string[] };
  expect(info.cameraProfiles, 'immich-render lists no Adobe Standard: is the Camera Raw folder mounted?').toContain(
    'Adobe Standard',
  );
  const profile = await fetch(`${renderUrl}/profile?path=${encodeURIComponent(path)}&name=Adobe%20Standard`);
  expect(profile.status).toBe(200);
  return { info, blob: new Uint8Array(await profile.arrayBuffer()) };
};

const openLightroomOnly = async (
  page: Page,
  { data, api, app }: Fixtures,
  original: { asShotWhite: { x: number; y: number } | null; cameraProfiles: string[] },
  blob?: Uint8Array,
) => {
  const bytes = new Uint8Array(readFileSync(join(fixtures, RAW)));
  const asset = factory.asset({ originalFileName: 'DSC_0001.NEF', originalPath: '/photos/DSC_0001.NEF' });
  data.addAssets(asset);
  data.setFotufilmEdits(asset.id, { ...data.getFotufilmEdits(asset.id), lightroom: [lightroom] });
  data.setFotufilmOriginal(asset.id, { ...original, problem: null });
  api.on({ downloadAsset: () => ({ body: bytes, contentType: 'application/octet-stream' }) });
  if (blob) {
    api.on({ getFotufilmCameraProfile: () => ({ body: blob, contentType: 'application/octet-stream' }) });
  }
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
  });

  await page.goto(Route.viewAsset({ id: asset.id }));
  await app.viewer.waitForAsset(asset);
  await page.keyboard.press('e');
  await expect(page.getByTestId('darkroom')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('darkroom-versions')).toHaveAttribute('data-loaded', 'lightroom:DSC_0001.xmp');
  await expect(preview(page)).toHaveAttribute('data-engine', 'ready', { timeout: 300_000 });
  await expect
    .poll(async () => Number(await preview(page).getAttribute('data-frames')), { timeout: 300_000 })
    .toBeGreaterThan(0);
  return { errors };
};

test.describe('a Lightroom edit with Adobe Standard, on the real engine', () => {
  test('opens showing it, with Adobe Standard rendered from the real profile', async ({ page, data, api, app }) => {
    needs({ container: true });
    const { info, blob } = await fromContainer();

    const { errors } = await openLightroomOnly(
      page,
      { data, api, app },
      { asShotWhite: info.asShotWhite, cameraProfiles: info.cameraProfiles ?? [] },
      blob,
    );

    await expect(preview(page)).toHaveAttribute('data-profile', 'Adobe Standard', { timeout: 300_000 });
    await expect(page.getByTestId('darkroom-camera-profile')).toHaveAttribute('data-fallback', 'false');
    const opened = await settledPixels(page);

    // The same edit on Camera default, then back on Adobe Standard: each capture is of a frame drawn
    // after the switch, so the profile's first application (in a worker) cannot be mistaken for it.
    await page.getByTestId('darkroom-camera-profile').locator('select').selectOption('');
    await expect(preview(page)).toHaveAttribute('data-profile', '');
    const withoutProfile = await settledPixels(page, opened.frames);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(preview(page)).toHaveAttribute('data-profile', 'Adobe Standard');
    const withProfile = await settledPixels(page, withoutProfile.frames);

    expect(withProfile.pixels.length).toBe(withoutProfile.pixels.length);
    // The profile changes the colour of much of the picture, or it was never applied.
    expect(differing(withProfile.pixels, withoutProfile.pixels)).toBeGreaterThan(withProfile.pixels.length / 20);

    await page.getByTestId('darkroom-status').click();
    await expect(page.getByTestId('darkroom-profile-fallback')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('with no profiles folder, opens with Camera default and an approximated flag, and nothing errors', async ({
    page,
    data,
    api,
    app,
  }) => {
    needs({ container: false });

    const { errors } = await openLightroomOnly(
      page,
      { data, api, app },
      {
        asShotWhite: null,
        cameraProfiles: [],
      },
    );

    await expect(preview(page)).toHaveAttribute('data-profile', '');
    await expect(page.getByTestId('darkroom-camera-profile')).toHaveAttribute('data-profile', 'Adobe Standard');
    await expect(page.getByTestId('darkroom-camera-profile')).toHaveAttribute('data-fallback', 'true');
    await page.getByTestId('darkroom-status').click();
    await expect(page.getByTestId('darkroom-profile-fallback')).toHaveAttribute('data-kind', 'approximated');
    expect(errors).toEqual([]);
  });
});
