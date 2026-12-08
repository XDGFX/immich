// Immich fork: the darkroom's photo, zoomed and compared. A click toggles fit and 100% at the clicked
// point, a drag pans, a pinch (a wheel with Ctrl) zooms about the pointer, a plain wheel pans, and a
// press held still compares with the photo unedited until it is let go. Against the stand-in engine,
// which records every render; the zoom's geometry itself is zoom.spec.ts's.
import { HOLD_MS, MAX_ZOOM, viewRegion } from '#lib/darkroom/zoom.ts';
import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { recorded, regionRenders, useStandInEngine } from '#test/medium/stand-in-engine.ts';
import { newEdit } from '@immich/edit-model';
import type { AssetResponseDto } from '@immich/sdk';
import type { Page } from '@playwright/test';

const FRAME = { width: 6000, height: 4000 };

test.describe('the darkroom photo, zoomed', () => {
  let photo: AssetResponseDto;

  test.beforeEach(async ({ page, data }) => {
    photo = factory.asset({
      originalFileName: 'IMG_0001.JPG',
      originalPath: '/photos/IMG_0001.JPG',
      width: 3000,
      height: 2000,
    });
    data.addAssets([photo]);
    await useStandInEngine(page, { frame: FRAME });
  });

  const open = async (page: Page, app: { viewer: { waitForAsset: (asset: AssetResponseDto) => Promise<void> } }) => {
    await page.goto(Route.viewAsset({ id: photo.id }));
    await app.viewer.waitForAsset(photo);
    await page.keyboard.press('e');
    const viewport = page.getByTestId('darkroom-viewport');
    await expect(viewport).toHaveAttribute('data-zoom', 'fit');
    const box = (await viewport.boundingBox())!;
    const ratio = await page.evaluate(() => devicePixelRatio);
    const stage = { width: box.width * ratio, height: box.height * ratio };
    return { viewport, box, ratio, stage, middle: { x: box.x + box.width / 2, y: box.y + box.height / 2 } };
  };

  test('a click goes to 100% and develops what it shows, at full size; another goes back to fit', async ({
    page,
    app,
  }) => {
    const { viewport, middle, stage } = await open(page, app);

    await expect(page.getByTestId('darkroom-zoom-level')).toHaveCount(0);
    await page.mouse.click(middle.x, middle.y);

    await expect(viewport).toHaveAttribute('data-zoom', '1');
    await expect(page.getByTestId('darkroom-zoom-level')).toHaveText('100 %');
    const expected = viewRegion({ zoom: 1, centre: { x: 0.5, y: 0.5 } }, stage, FRAME)!;
    await expect
      .poll(() => regionRenders(page).then((renders) => renders.at(-1)))
      .toMatchObject({ region: expected.region, scale: 1 });
    await expect(viewport).toHaveAttribute(
      'data-region',
      `${expected.region.x},${expected.region.y},${expected.region.width},${expected.region.height}@1`,
    );

    await page.mouse.click(middle.x, middle.y);
    await expect(viewport).toHaveAttribute('data-zoom', 'fit');
  });

  test('a double-click zooms in and back out, never further', async ({ page, app }) => {
    const { viewport, middle } = await open(page, app);

    await page.mouse.dblclick(middle.x, middle.y);

    await expect(viewport).toHaveAttribute('data-zoom', 'fit');
  });

  test('a drag pans a zoomed view, and the region it then shows is developed once it rests', async ({ page, app }) => {
    const { viewport, middle, ratio, stage } = await open(page, app);
    await page.mouse.click(middle.x, middle.y);
    await expect(viewport).toHaveAttribute('data-zoom', '1');
    await expect.poll(() => regionRenders(page).then((renders) => renders.length)).toBeGreaterThan(0);

    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.move(middle.x - 100, middle.y - 50, { steps: 8 });
    await page.mouse.up();

    // Dragged left and up: the view shows what was right and below, 100 and 50 CSS pixels' worth at 100%.
    const centre = { x: 0.5 + (100 * ratio) / FRAME.width, y: 0.5 + (50 * ratio) / FRAME.height };
    const expected = viewRegion({ zoom: 1, centre }, stage, FRAME)!;
    await expect.poll(() => regionRenders(page).then((renders) => renders.at(-1)?.region)).toEqual(expected.region);
    await expect(viewport).toHaveAttribute('data-zoom', '1');
  });

  test('a pinch zooms about the pointer, and a plain wheel pans only once zoomed', async ({ page, app }) => {
    const { viewport, middle } = await open(page, app);
    await page.mouse.move(middle.x, middle.y);

    await page.mouse.wheel(0, 300);
    await expect(viewport).toHaveAttribute('data-zoom', 'fit');

    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -2000);
    await page.keyboard.up('Control');
    await expect(viewport).toHaveAttribute('data-zoom', String(MAX_ZOOM));

    const before = await regionRenders(page).then((renders) => renders.length);
    await page.mouse.wheel(0, 200);
    await expect.poll(() => regionRenders(page).then((renders) => renders.length)).toBeGreaterThan(before);
  });

  test('a click on the photo takes the keys back from the last slider used', async ({ page, app }) => {
    const { viewport, middle } = await open(page, app);
    const exposure = page
      .locator('[data-panel="light"]')
      .getByRole('slider', { name: 'darkroom_control_exposure', exact: true });
    await exposure.focus();
    await expect(exposure).toBeFocused();

    await page.mouse.click(middle.x, middle.y);
    await expect(viewport).toHaveAttribute('data-zoom', '1');
    await page.keyboard.press('-');

    await expect(exposure).not.toBeFocused();
    await expect(viewport).not.toHaveAttribute('data-zoom', '1');
    await expect(exposure).toHaveValue('0');
  });

  test('+ and - step the zoom; Ctrl+0 fits', async ({ page, app }) => {
    const { viewport } = await open(page, app);

    await page.keyboard.press('=');
    await expect(viewport).not.toHaveAttribute('data-zoom', 'fit');
    await page.keyboard.press('Control+0');
    await expect(viewport).toHaveAttribute('data-zoom', 'fit');
  });

  test("a press held still shows the photo unedited, crop kept, until it is let go, and doesn't zoom", async ({
    page,
    app,
  }) => {
    const { viewport, middle } = await open(page, app);
    const defaults = newEdit({ id: 'x', name: '' }).parts;
    const exposure = page
      .locator('[data-panel="light"]')
      .getByRole('slider', { name: 'darkroom_control_exposure', exact: true });
    await exposure.evaluate((input: HTMLInputElement) => {
      input.value = '1.5';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect.poll(() => recorded(page).then(({ renders }) => renders.at(-1)?.request.light.exposure)).toBe(1.5);
    const edited = await recorded(page).then(({ renders }) => renders.length);

    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.waitForTimeout(HOLD_MS + 100);
    await expect(viewport).toHaveAttribute('data-comparing', 'true');
    await expect(viewport.locator('[data-view="unedited"]')).toBeVisible();
    await page.mouse.up();

    await expect(viewport).toHaveAttribute('data-comparing', 'false');
    await expect(viewport).toHaveAttribute('data-zoom', 'fit');
    // Shown from a render of the photo with every adjustment at its default, made after the edit.
    const { renders } = await recorded(page);
    const unedited = renders
      .slice(edited)
      .filter((render) => render.request.light.exposure === defaults.light.exposure);
    expect(unedited.length).toBeGreaterThan(0);
  });

  test('Space held compares as well', async ({ page, app }) => {
    const { viewport } = await open(page, app);

    await page.keyboard.down(' ');
    await expect(viewport).toHaveAttribute('data-comparing', 'true');
    await page.keyboard.up(' ');
    await expect(viewport).toHaveAttribute('data-comparing', 'false');
  });

  test('crop mode keeps its own pointer: a click there does not zoom', async ({ page, app }) => {
    const { viewport, middle } = await open(page, app);

    await page.keyboard.press('r');
    await page.mouse.click(middle.x, middle.y);
    await page.keyboard.press('Escape');

    await expect(viewport).toHaveAttribute('data-zoom', 'fit');
  });
});

test.describe('the darkroom photo at fit', () => {
  for (const frame of [
    { width: 6000, height: 4000 },
    { width: 3000, height: 4500 },
  ]) {
    test(`a ${frame.width > frame.height ? 'landscape' : 'portrait'} photo fits inside the stage and leaves the strip bar clickable`, async ({
      page,
      app,
      data,
    }) => {
      const photo = factory.asset({
        originalFileName: 'IMG_0001.JPG',
        originalPath: '/photos/IMG_0001.JPG',
        width: frame.width,
        height: frame.height,
      });
      data.addAssets([photo]);
      await useStandInEngine(page, { frame, fullSize: true });
      await page.goto(Route.viewAsset({ id: photo.id }));
      await app.viewer.waitForAsset(photo);
      await page.keyboard.press('e');
      const viewport = page.getByTestId('darkroom-viewport');
      await expect(viewport).toHaveAttribute('data-zoom', 'fit');
      await expect.poll(() => page.getByTestId('darkroom-preview').getAttribute('data-frames')).not.toBe('0');

      const stage = (await viewport.boundingBox())!;
      const shown = (await viewport.locator('canvas[data-view="after"]').boundingBox())!;
      expect(shown.y).toBeGreaterThanOrEqual(stage.y - 1);
      expect(shown.y + shown.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
      expect(shown.x + shown.width).toBeLessThanOrEqual(stage.x + stage.width + 1);
      // The photo is as large as fits: one side meets the stage.
      expect(Math.max(shown.width / stage.width, shown.height / stage.height)).toBeGreaterThan(0.98);
      // Nothing of the photo's covers the strip bar: a click would reach the button.
      await page.getByRole('button', { name: 'darkroom_filmstrip_hide' }).click({ trial: true, timeout: 5000 });
    });
  }
});

test.describe('the darkroom saying it is busy', () => {
  const open = async (
    page: Page,
    app: { viewer: { waitForAsset: (asset: AssetResponseDto) => Promise<void> } },
    data: { addAssets: (assets: AssetResponseDto[]) => void },
    options: Parameters<typeof useStandInEngine>[1],
  ) => {
    const photo = factory.asset({
      originalFileName: 'IMG_0001.JPG',
      originalPath: '/photos/IMG_0001.JPG',
      width: 3000,
      height: 2000,
    });
    data.addAssets([photo]);
    await useStandInEngine(page, { frame: FRAME, ...options });
    await page.goto(Route.viewAsset({ id: photo.id }));
    await app.viewer.waitForAsset(photo);
    await page.keyboard.press('e');
  };

  test('opening says what it is doing, step by step, until the GPU has taken over, and editing works meanwhile', async ({
    page,
    app,
    data,
  }) => {
    await open(page, app, data, { openMs: 800, gpuAfterMs: 1600 });
    const opening = page.getByTestId('darkroom-opening');

    await expect(opening).toHaveAttribute('data-step', 'decoding');
    await expect(opening).toContainText('darkroom_opening_decoding');
    // The panels work while it opens.
    await page
      .locator('[data-panel="light"]')
      .getByRole('slider', { name: 'darkroom_control_exposure', exact: true })
      .fill('0.5');
    await expect(opening).toHaveAttribute('data-step', 'gpu');
    await expect(opening.locator('.bar span')).toHaveAttribute('style', /width: 50%/);
    await expect(opening).toHaveCount(0);
    await expect(page.getByTestId('darkroom-preview')).toHaveAttribute('data-opening', 'done');
  });

  test('a change that takes a while shows the busy mark until its frame is drawn', async ({ page, app, data }) => {
    await open(page, app, data, { gpuAfterMs: 0 });
    await expect(page.getByTestId('darkroom-preview')).toHaveAttribute('data-opening', 'done');
    await page.evaluate(
      () => ((globalThis as unknown as { __engine: { wholeDelay: number } }).__engine.wholeDelay = 800),
    );
    const busy = page.getByTestId('darkroom-busy');

    await page
      .locator('[data-panel="light"]')
      .getByRole('slider', { name: 'darkroom_control_exposure', exact: true })
      .evaluate((input: HTMLInputElement) => {
        input.value = '0.9';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });

    await expect(busy).toBeVisible();
    await expect(page.getByTestId('darkroom-preview')).toHaveAttribute('aria-busy', 'true');
    await expect(busy).toHaveCount(0, { timeout: 5000 });
  });
});

test.describe('the darkroom latency readout', () => {
  test('Shift+L shows it, with a line a change, and it is still shown when the editor opens again', async ({
    page,
    app,
    data,
  }) => {
    const photo = factory.asset({
      originalFileName: 'IMG_0001.JPG',
      originalPath: '/photos/IMG_0001.JPG',
      width: 3000,
      height: 2000,
    });
    data.addAssets([photo]);
    await useStandInEngine(page, { frame: FRAME });
    await page.goto(Route.viewAsset({ id: photo.id }));
    await app.viewer.waitForAsset(photo);
    await page.keyboard.press('e');
    const readout = page.getByTestId('darkroom-latency');
    await expect(page.getByTestId('darkroom-viewport')).toHaveAttribute('data-zoom', 'fit');
    await expect(readout).toHaveCount(0);

    await page.keyboard.press('Shift+L');
    await page
      .locator('[data-panel="light"]')
      .getByRole('slider', { name: 'darkroom_control_exposure', exact: true })
      .evaluate((input: HTMLInputElement) => {
        input.value = '0.7';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });

    await expect(readout.getByText(/^input→first \d+ ms, →settled \d+ ms · simd · /)).toBeVisible();

    await page.reload();
    await app.viewer.waitForAsset(photo);
    await page.keyboard.press('e');
    await expect(readout).toBeVisible();
  });
});
