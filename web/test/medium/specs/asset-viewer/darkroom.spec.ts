import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import type { AssetResponseDto } from '@immich/sdk';
import type { Page } from '@playwright/test';

// Immich fork: the darkroom editor. The browser engine is blocked, so the preview is Immich's own
// unedited image and these specs check the editor's behaviour, not its pixels.

const darkroom = (page: Page) => {
  const root = page.getByTestId('darkroom');
  const preview = page.getByTestId('darkroom-preview');
  const filmstrip = page.getByTestId('darkroom-filmstrip');
  return {
    root,
    preview,
    filmstrip,
    panels: root.locator('[data-panel]'),
    panelSwitch: (label: string) => root.getByRole('switch', { name: `${label} on` }),
    compare: (label: 'Edit' | 'Split' | 'Side by side') => root.getByRole('radio', { name: label, exact: true }),
    splitHandle: page.getByTestId('darkroom-split-handle'),
    history: page.getByTestId('darkroom-history'),
    frame: (asset: AssetResponseDto) => filmstrip.locator(`[data-asset="${asset.id}"]`),
    save: root.getByRole('button', { name: 'Save', exact: true }),
  };
};

const shoot = () => {
  const day = '2026-06-20';
  return ['08', '09', '10'].map((hour, index) =>
    factory.asset({
      originalFileName: `IMG_000${index + 1}.JPG`,
      fileCreatedAt: `${day}T${hour}:00:00.000Z`,
      width: 3000,
      height: 2000,
    }),
  );
};

test.describe('darkroom', () => {
  let photos: AssetResponseDto[];

  test.beforeEach(async ({ page, data, app }) => {
    await page.route('**/engine/**', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: "throw new Error('No engine in this test');" }),
    );
    photos = shoot();
    data.addAssets(photos);
    await page.goto(Route.viewAsset({ id: photos[1].id }));
    await app.viewer.waitForAsset(photos[1]);
    await page.keyboard.press('e');
    await expect(darkroom(page).root).toHaveAttribute('data-ready', 'true');
  });

  test("the edit button opens the darkroom, with the panels in engine order and none of Immich's crop tools", async ({
    page,
  }) => {
    const room = darkroom(page);

    await expect(room.panels).toHaveCount(5);
    expect(await room.panels.evaluateAll((panels) => panels.map((panel) => panel.dataset.panel))).toEqual([
      'film',
      'light',
      'colour',
      'grade',
      'grain',
    ]);
    await expect(page.getByTestId('detail-panel')).toHaveCount(0);
  });

  test("a panel's switch turns its part off and on, and a save carries the switches", async ({ page, api }) => {
    const room = darkroom(page);
    const light = room.panelSwitch('Light');

    await expect(light).toHaveAttribute('aria-checked', 'true');
    await light.click();
    await expect(light).toHaveAttribute('aria-checked', 'false');
    await room.panelSwitch('Grain').click();
    await room.panelSwitch('Grain').click();
    await room.save.click();

    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photos[1].id },
      body: {
        edit: expect.objectContaining({
          parts: expect.objectContaining({
            light: expect.objectContaining({ enabled: false }),
            grain: expect.objectContaining({ enabled: true }),
            film: expect.objectContaining({ enabled: true }),
          }),
        }),
      },
    });
    await expect(room.history.locator('[data-kind="switch"]')).toHaveCount(3);
  });

  test('compares before and after in place, split and side by side', async ({ page }) => {
    const room = darkroom(page);

    await page.keyboard.press('\\');
    await expect(room.preview).toHaveAttribute('data-showing', 'before');
    await page.keyboard.press('\\');
    await expect(room.preview).toHaveAttribute('data-showing', 'after');

    await page.keyboard.press('y');
    await expect(room.preview).toHaveAttribute('data-compare', 'side');
    await expect(room.preview.locator('[data-view]')).toHaveCount(2);

    await room.compare('Split').click();
    await expect(room.preview).toHaveAttribute('data-compare', 'split');
    const handle = await room.splitHandle.boundingBox();
    const frame = await room.preview.boundingBox();
    await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + handle!.height / 2);
    await page.mouse.down();
    await page.mouse.move(frame!.x + frame!.width * 0.25, handle!.y + handle!.height / 2, { steps: 4 });
    await page.mouse.up();
    const moved = await room.splitHandle.boundingBox();
    expect(moved!.x).toBeLessThan(handle!.x - 50);

    await room.compare('Edit').click();
    await expect(room.preview).toHaveAttribute('data-compare', 'edit');
  });

  test('Esc leaves the before view, then compare, and only then closes the editor', async ({ page, app }) => {
    const room = darkroom(page);
    await page.keyboard.press('y');
    await page.keyboard.press('\\');
    await expect(room.preview).toHaveAttribute('data-showing', 'before');

    await page.keyboard.press('Escape');
    await expect(room.preview).toHaveAttribute('data-showing', 'after');
    await expect(room.preview).toHaveAttribute('data-compare', 'edit');

    await page.keyboard.press('y');
    await page.keyboard.press('Escape');
    await expect(room.preview).toHaveAttribute('data-compare', 'edit');
    await expect(room.root).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(room.root).toBeHidden();
    await expect(app.viewer.media(photos[1])).toBeVisible();
  });

  test("culls the shoot with Lightroom's keys and undoes each step", async ({ page, api }) => {
    const room = darkroom(page);
    const open = room.frame(photos[1]);
    await expect(room.frame(photos[0])).toBeVisible();
    await expect(open).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('3');
    await expect(open).toHaveAttribute('data-rating', '3');
    await page.keyboard.press('p');
    await expect(open).toHaveAttribute('data-favourite', 'true');
    await page.keyboard.press('x');
    await expect(open).toHaveAttribute('data-trashed', 'true');

    await page.keyboard.press('ControlOrMeta+z');
    await expect(open).toHaveAttribute('data-trashed', 'false');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(open).toHaveAttribute('data-favourite', 'false');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(open).toHaveAttribute('data-rating', '0');

    expect(api.updateAsset).toHaveBeenCalledWith({ params: { id: photos[1].id }, body: { rating: 3 } });
    expect(api.updateAsset).toHaveBeenCalledWith({ params: { id: photos[1].id }, body: { isFavorite: true } });
    expect(api.deleteAssets).toHaveBeenCalledWith({ body: { ids: [photos[1].id] } });
    expect(api.restoreAssets).toHaveBeenCalledWith({ body: { ids: [photos[1].id] } });
    expect(api.updateAsset).toHaveBeenCalledWith({ params: { id: photos[1].id }, body: { isFavorite: false } });
    expect(api.updateAsset).toHaveBeenCalledWith({ params: { id: photos[1].id }, body: { rating: null } });
  });

  test('moves through the shoot with the arrow keys', async ({ page }) => {
    const room = darkroom(page);
    await expect(room.frame(photos[2])).toBeVisible();

    await page.keyboard.press('ArrowRight');
    await expect(room.frame(photos[2])).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(room.frame(photos[0])).toHaveAttribute('aria-selected', 'true');
  });
});
