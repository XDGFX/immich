import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { recorded, sent, useStandInEngine } from '#test/medium/stand-in-engine.ts';
import { newEdit, type Edit } from '@immich/edit-model';
import type { AssetResponseDto } from '@immich/sdk';
import type { Page } from '@playwright/test';

// Immich fork: crop mode (R). The browser engine is blocked, so the frame sits over Immich's unedited
// preview; these specs check the frame, the panel, the history and what a save sends. The UI runs in
// the dev locale, so text is located by its i18n key.

const crop = (page: Page) => {
  const root = page.getByTestId('darkroom');
  const panel = page.getByTestId('darkroom-crop-panel');
  return {
    root,
    overlay: page.getByTestId('darkroom-crop'),
    frame: page.getByTestId('darkroom-crop-frame'),
    photo: page.getByTestId('darkroom-crop-photo'),
    panel,
    ratio: (key: string) => panel.locator(`[data-ratio="${key}"][role="radio"]`),
    button: (key: string) => panel.getByRole('button', { name: key, exact: true }),
    keep: panel.getByRole('switch', { name: 'darkroom_crop_keep_in_frame' }),
    straighten: panel.getByRole('slider', { name: 'darkroom_crop_straighten', exact: true }),
    steps: page.getByTestId('darkroom-history').locator('[data-kind="crop"]'),
    save: root.getByRole('button', { name: 'darkroom_save', exact: true }),
  };
};

const edge = async (
  frame: ReturnType<typeof crop>['frame'],
  name: 'left' | 'top' | 'right' | 'bottom' | 'angle' | 'ratio',
) => Number(await frame.getAttribute(`data-${name}`));

/** The angle the straighten specs turn the frame by, in degrees. */
const STRAIGHTENED = -10;

/** Sets the straighten slider as a drag would end: input, then change. */
const straighten = async (slider: ReturnType<typeof crop>['straighten']) => {
  await slider.evaluate((input: HTMLInputElement, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, STRAIGHTENED);
};

test.describe('darkroom crop mode', () => {
  let photo: AssetResponseDto;

  const openCrop = async (
    page: Page,
    app: { viewer: { waitForAsset: (asset: AssetResponseDto) => Promise<void> } },
  ) => {
    await page.goto(Route.viewAsset({ id: photo.id }));
    await app.viewer.waitForAsset(photo);
    await page.keyboard.press('e');
    await expect(crop(page).root).toHaveAttribute('data-ready', 'true');
    await page.keyboard.press('r');
    await expect(crop(page).overlay).toBeVisible();
  };

  test.beforeEach(async ({ page, data }) => {
    // Only the bundle (ENGINE_URL), so a dev server's own src/lib/engine modules still load.
    await page.route('**/engine/immich-engine.js', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: "throw new Error('No engine in this test');" }),
    );
    photo = factory.asset({
      originalFileName: 'IMG_0001.JPG',
      originalPath: '/photos/2026/06/20/IMG_0001.JPG',
      width: 3000,
      height: 2000,
    });
    data.addAssets([photo]);
  });

  test('R shows the frame over the whole photograph and the crop tools; Esc leaves crop mode before closing', async ({
    page,
    app,
  }) => {
    await openCrop(page, app);
    const room = crop(page);

    await expect(room.panel).toBeVisible();
    await expect(room.root.locator('[data-panel]')).toHaveCount(0);
    await expect(room.frame).toHaveAttribute('data-left', '0');
    await expect(room.frame).toHaveAttribute('data-right', '1');
    await expect(room.ratio('original')).toHaveAttribute('aria-checked', 'true');
    await expect(room.keep).toHaveAttribute('aria-checked', 'true');

    await page.keyboard.press('Escape');
    await expect(room.overlay).toBeHidden();
    await expect(room.root.locator('[data-panel]').first()).toBeVisible();
    await expect(room.root).toBeVisible();

    await page.keyboard.press('r');
    await expect(room.overlay).toBeVisible();
    await page.keyboard.press('r');
    await expect(room.overlay).toBeHidden();

    await page.keyboard.press('Escape');
    await expect(room.root).toBeHidden();
  });

  test("every one of the panel's controls sits inside it, clear of both edges as the other panels' are", async ({
    page,
    app,
  }) => {
    await openCrop(page, app);
    const panel = (await crop(page).panel.boundingBox())!;
    // PanelSection's side padding.
    const inset = 8;

    const controls = crop(page).panel.locator('button, input, [role="switch"], [role="radio"], output');
    const boxes = await controls.evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right };
      }),
    );

    expect(boxes.length).toBeGreaterThan(5);
    for (const box of boxes) {
      expect(box.left).toBeGreaterThanOrEqual(panel.x + inset);
      expect(box.right).toBeLessThanOrEqual(panel.x + panel.width - inset);
    }
  });

  test('the frame follows the chosen ratio at once, and the swap turns it portrait', async ({ page, app }) => {
    await openCrop(page, app);
    const room = crop(page);

    await room.ratio('1:1').click();
    await expect(room.frame).toHaveAttribute('data-ratio', '1.0000');
    const box = (await room.frame.boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(1, 1);

    await room.ratio('4:5').click();
    await expect(room.frame).toHaveAttribute('data-ratio', '1.2500');
    await room.button('darkroom_crop_swap').click();
    await expect(room.frame).toHaveAttribute('data-ratio', '0.8000');
    await expect(room.panel).toHaveAttribute('data-portrait', 'true');
    // The refit frame is centred.
    expect((await edge(room.frame, 'left')) + (await edge(room.frame, 'right'))).toBeCloseTo(1, 5);

    await expect(room.steps).toHaveCount(3);
  });

  test('straightening with "Keep photo in frame" pulls the corners in; without it they stay', async ({ page, app }) => {
    await openCrop(page, app);
    const room = crop(page);

    // Turned anticlockwise, the stored corners (top left, bottom right) are the frame's left and
    // right extremes: kept in frame they come in from the photograph's sides.
    await straighten(room.straighten);
    await expect(room.frame).toHaveAttribute('data-angle', String(STRAIGHTENED));
    expect(await edge(room.frame, 'left')).toBeGreaterThan(0);
    expect(await edge(room.frame, 'top')).toBeGreaterThan(0);
    expect(await edge(room.frame, 'right')).toBeLessThan(1);
    expect(await edge(room.frame, 'bottom')).toBeLessThan(1);
    await expect(room.steps).toHaveCount(1);

    await room.button('darkroom_crop_reset').click();
    await expect(room.frame).toHaveAttribute('data-angle', '0');
    await room.keep.click();
    await expect(room.keep).toHaveAttribute('aria-checked', 'false');
    await straighten(room.straighten);
    await expect(room.frame).toHaveAttribute('data-angle', String(STRAIGHTENED));
    await expect(room.frame).toHaveAttribute('data-left', '0');
    await expect(room.frame).toHaveAttribute('data-right', '1');

    await room.keep.click();
    expect(await edge(room.frame, 'left')).toBeGreaterThan(0);
    await expect(room.steps).toHaveCount(4);
  });

  test('dragging an edge moves it, with the thirds shown while dragging, as one step', async ({ page, app }) => {
    await openCrop(page, app);
    const room = crop(page);
    const handle = (await room.frame.locator('[data-handle="e"]').boundingBox())!;

    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x - 80, handle.y + handle.height / 2, { steps: 4 });
    await expect(room.frame.locator('.third')).toHaveCount(4);
    await page.mouse.up();

    await expect(room.frame.locator('.third')).toHaveCount(0);
    expect(await edge(room.frame, 'right')).toBeLessThan(0.99);
    await expect(room.frame).toHaveAttribute('data-left', '0');
    await expect(room.steps).toHaveCount(1);

    await page.keyboard.press('ControlOrMeta+z');
    await expect(room.frame).toHaveAttribute('data-right', '1');
  });

  test('rotates and mirrors, and a save sends the crop part as the frame shows it', async ({ page, app, api }) => {
    await openCrop(page, app);
    const room = crop(page);

    await room.button('darkroom_crop_rotate_right').click();
    await expect(room.photo).toHaveAttribute('data-turns', '1');
    await room.button('darkroom_crop_mirror').click();
    await expect(room.photo).toHaveAttribute('data-mirror', 'true');
    await room.ratio('1:1').click();
    await expect(room.frame).toHaveAttribute('data-ratio', '1.0000');
    await expect(room.steps).toHaveCount(3);
    const [left, top, right, bottom] = await Promise.all(
      (['left', 'top', 'right', 'bottom'] as const).map((name) => edge(room.frame, name)),
    );

    await room.save.click();

    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: {
        edit: expect.objectContaining({
          parts: expect.objectContaining({
            crop: { quarterTurns: 1, mirror: true, angle: 0, left, top, right, bottom },
          }),
        }),
      },
    });
    // Turned, the 3000 × 2000 photograph is 2000 × 3000: a square is its full width and 2/3 of its height.
    expect([left, right]).toEqual([0, 1]);
    expect(bottom - top).toBeCloseTo(2 / 3, 5);
  });

  test("takes the photograph's shape from immich-render, never from the size of its last render", async ({
    page,
    app,
    data,
  }) => {
    // Once a crop has rendered, the asset's width and height are the cropped output's: here a square.
    photo = factory.asset({
      originalFileName: 'IMG_0002.JPG',
      originalPath: '/photos/2026/06/20/IMG_0002.JPG',
      width: 1200,
      height: 1200,
    });
    data.addAssets([photo]);
    data.setFotufilmOriginal(photo.id, { width: 3000, height: 1000 });

    await openCrop(page, app);
    const room = crop(page);

    await expect(room.ratio('original')).toHaveAttribute('aria-checked', 'true');
    await expect(room.frame).toHaveAttribute('data-ratio', '3.0000');
  });

  test.describe('with the engine', () => {
    /** A saved, current edit of the photo, as `change` makes it. */
    const saved = (change: (edit: Edit) => void) => {
      const edit = newEdit({ id: 'a', name: 'Saved' });
      change(edit);
      return { edits: [edit], currentId: 'a' };
    };
    /** The last request the bundle was asked the lens-corrected area of. */
    const lastValidRequest = async (page: Page) => {
      const { validRequests } = await recorded(page);
      return validRequests.at(-1);
    };
    const sentCrop = async (page: Page) => {
      const crop = await sent(page, 'frame', (request) => request.crop);
      return crop ?? null;
    };

    test('the preview renders the crop, and crop mode the whole photograph for its frame', async ({
      page,
      app,
      data,
    }) => {
      const corners = { left: 0.1, top: 0.2, right: 0.9, bottom: 0.8 };
      await useStandInEngine(page);
      data.setFotufilmEdits(photo.id, {
        ...data.getFotufilmEdits(photo.id),
        ...saved((edit) => Object.assign(edit.parts.crop, corners, { quarterTurns: 1 })),
      });

      await page.goto(Route.viewAsset({ id: photo.id }));
      await app.viewer.waitForAsset(photo);
      await page.keyboard.press('e');
      await expect.poll(() => sentCrop(page)).toMatchObject({ enabled: true, quarterTurns: 1, ...corners });

      await page.keyboard.press('r');
      await expect(crop(page).overlay).toBeVisible();
      await expect.poll(() => sentCrop(page)).toBeNull();
      await expect(crop(page).photo.locator('canvas')).toBeVisible();
      await expect(crop(page).photo).toHaveAttribute('data-turns', '1');

      await page.keyboard.press('r');
      await expect.poll(() => sentCrop(page)).toMatchObject(corners);
    });

    test('"Keep photo in frame" keeps the frame inside what the lens correction leaves', async ({
      page,
      app,
      data,
    }) => {
      await useStandInEngine(page, { lensInset: 0.1 });
      data.setFotufilmEdits(photo.id, {
        ...data.getFotufilmEdits(photo.id),
        ...saved((edit) => (edit.parts.lens.manualDistortion = 30)),
      });

      await openCrop(page, app);
      const room = crop(page);
      // The bundle is asked for this lens, on the photograph before any crop.
      await expect.poll(() => lastValidRequest(page)).toMatchObject({ lens: { manualDistortion: 30 } });
      expect(await lastValidRequest(page)).not.toHaveProperty('crop');
      await expect(room.frame).toHaveAttribute('data-left', '0');

      await room.keep.click();
      await room.keep.click();

      await expect(room.keep).toHaveAttribute('aria-checked', 'true');
      await expect.poll(() => edge(room.frame, 'left')).toBeGreaterThan(0.09);
      expect(await edge(room.frame, 'left')).toBeLessThan(0.25);
      expect(await edge(room.frame, 'right')).toBeLessThan(0.91);
    });
  });
});
