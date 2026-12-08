import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { EDITOR_HEARTBEAT_MS } from '@immich/edit-model';
import type { AssetResponseDto } from '@immich/sdk';
import type { Page } from '@playwright/test';

// Immich fork: the darkroom editor. The browser engine is blocked, so the preview is Immich's own
// unedited image and these specs check the editor's behaviour, not its pixels. The UI runs in the
// dev locale, so text is located by its i18n key.

const darkroom = (page: Page) => {
  const root = page.getByTestId('darkroom');
  const preview = page.getByTestId('darkroom-preview');
  const filmstrip = page.getByTestId('darkroom-filmstrip');
  const panel = (name: string) => root.locator(`[data-panel="${name}"]`);
  return {
    root,
    preview,
    filmstrip,
    panel,
    panels: root.locator('[data-panel]'),
    panelSwitch: (name: string) => panel(name).getByRole('switch'),
    slider: (name: string, key: string) => panel(name).getByRole('slider', { name: key, exact: true }),
    compare: (key: 'darkroom_compare_edit' | 'darkroom_compare_split' | 'darkroom_compare_side') =>
      root.getByRole('radio', { name: key, exact: true }),
    splitHandle: page.getByTestId('darkroom-split-handle'),
    history: page.getByTestId('darkroom-history'),
    frame: (asset: AssetResponseDto) => filmstrip.locator(`[data-asset="${asset.id}"]`),
    frames: filmstrip.locator('[data-asset]'),
    save: root.getByRole('button', { name: 'darkroom_save', exact: true }),
    saveError: page.getByTestId('darkroom-save-error'),
    unreadable: page.getByTestId('darkroom-unreadable'),
    status: page.getByTestId('darkroom-status'),
  };
};

/** Sets a range input as a drag would end: input, then change. */
const slide = async (page: Page, slider: ReturnType<ReturnType<typeof darkroom>['slider']>, value: number) => {
  await slider.evaluate((input: HTMLInputElement, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
};

/** Three originals in one folder; the shoot is the folder. */
const shoot = (folder = '/photos/2026/06/20') =>
  ['IMG_0001.JPG', 'IMG_0002.JPG', 'IMG_0003.JPG'].map((name, index) =>
    factory.asset({
      originalFileName: name,
      originalPath: `${folder}/${name}`,
      fileCreatedAt: `2026-06-20T0${8 + index}:00:00.000Z`,
      width: 3000,
      height: 2000,
    }),
  );

test.describe('darkroom', () => {
  let photos: AssetResponseDto[];

  const openEditor = async (
    page: Page,
    app: { viewer: { waitForAsset: (asset: AssetResponseDto) => Promise<void> } },
  ) => {
    await page.goto(Route.viewAsset({ id: photos[1].id }));
    await app.viewer.waitForAsset(photos[1]);
    await page.keyboard.press('e');
    await expect(darkroom(page).root).toHaveAttribute('data-ready', 'true');
  };

  test.beforeEach(async ({ page, data }) => {
    await page.route('**/engine/**', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: "throw new Error('No engine in this test');" }),
    );
    photos = shoot();
    data.addAssets(photos);
  });

  test("the edit button opens the darkroom, with the panels in engine order, in place of Immich's crop, rotate and mirror editor", async ({
    page,
    app,
  }) => {
    await openEditor(page, app);
    const room = darkroom(page);

    await expect(room.panels).toHaveCount(8);
    expect(await room.panels.evaluateAll((panels) => panels.map((panel) => panel.dataset.panel))).toEqual([
      'film',
      'lens',
      'light',
      'colour',
      'detail',
      'grade',
      'grain',
      'effects',
    ]);
    for (const control of [
      'editor_rotate_left',
      'editor_rotate_right',
      'editor_flip_horizontal',
      'editor_flip_vertical',
    ]) {
      await expect(page.getByRole('button', { name: control, exact: true })).toHaveCount(0);
    }
    for (const text of ['editor_reset_all_changes', 'editor_orientation', 'crop_aspect_ratio_free']) {
      await expect(page.getByText(text, { exact: true })).toHaveCount(0);
    }
  });

  test.describe('the camera profile', () => {
    test('is not offered for a JPEG, which has no camera profile to read it by', async ({ page, app }) => {
      await openEditor(page, app);

      await expect(darkroom(page).root.getByTestId('darkroom-camera-profile')).toHaveCount(0);
    });

    test('says why a raw has nothing but Camera default, and offers no empty menu', async ({ page, app, data }) => {
      const raw = factory.asset({ originalFileName: 'DSC_0001.NEF', originalPath: '/photos/2026/06/20/DSC_0001.NEF' });
      data.addAssets([raw]);
      data.setFotufilmOriginal(raw.id, { asShotWhite: null, cameraProfiles: [], problem: null });
      await page.goto(Route.viewAsset({ id: raw.id }));
      await app.viewer.waitForAsset(raw);
      await page.keyboard.press('e');
      const picker = darkroom(page).root.getByTestId('darkroom-camera-profile');

      await expect(picker).toBeVisible();
      await expect(picker.locator('select')).toBeDisabled();
      await expect(picker.getByText('darkroom_camera_profile_none')).toBeVisible();
    });
  });

  test.describe('leaving a photo with an unsaved edit', () => {
    const unsaved = (page: Page) => page.getByRole('dialog').filter({ hasText: 'darkroom_unsaved_prompt' });
    const choose = (page: Page, key: 'cancel' | 'darkroom_unsaved_discard' | 'save') =>
      unsaved(page).getByRole('button', { name: key, exact: true }).click();

    test('the version name and Save say an edit is unsaved, and stop saying so once it is saved', async ({
      page,
      app,
      api,
    }) => {
      await openEditor(page, app);
      const room = darkroom(page);
      const mark = page.getByTestId('darkroom-unsaved');
      await expect(mark).toHaveCount(0);
      await expect(room.save).toHaveAttribute('data-unsaved', 'false');

      await slide(page, room.slider('light', 'darkroom_control_exposure'), 0.6);
      await expect(mark).toBeVisible();
      await expect(room.save).toHaveAttribute('data-unsaved', 'true');

      await room.save.click();
      await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
      expect(api.saveFotufilmEdit).toHaveBeenCalledWith(expect.objectContaining({ params: { id: photos[1].id } }));
      await expect(mark).toHaveCount(0);
      await expect(room.save).toHaveAttribute('data-unsaved', 'false');
    });

    test('Escape asks first: Cancel stays, Discard leaves, and with nothing changed it leaves at once', async ({
      page,
      app,
    }) => {
      await openEditor(page, app);
      const room = darkroom(page);
      await slide(page, room.slider('light', 'darkroom_control_exposure'), 1.2);

      await page.keyboard.press('Escape');
      await expect(unsaved(page)).toBeVisible();
      await choose(page, 'cancel');
      await expect(unsaved(page)).toBeHidden();
      await expect(room.root).toBeVisible();
      await expect(room.slider('light', 'darkroom_control_exposure')).toHaveValue('1.2');

      await page.keyboard.press('Escape');
      await choose(page, 'darkroom_unsaved_discard');
      await expect(room.root).toBeHidden();

      // Unchanged: no question.
      await page.keyboard.press('e');
      await expect(room.root).toHaveAttribute('data-ready', 'true');
      await page.keyboard.press('Escape');
      await expect(unsaved(page)).toHaveCount(0);
      await expect(room.root).toBeHidden();
    });

    test('Save saves the edit and then moves on to the next photo', async ({ page, app, api }) => {
      await openEditor(page, app);
      const room = darkroom(page);
      await slide(page, room.slider('light', 'darkroom_control_exposure'), 0.8);

      await page.keyboard.press('ArrowRight');
      await choose(page, 'save');

      await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
      expect(api.saveFotufilmEdit).toHaveBeenCalledWith(expect.objectContaining({ params: { id: photos[1].id } }));
      await expect(room.frame(photos[2])).toHaveAttribute('aria-current', 'true');
    });

    test('the filmstrip and the close button ask too', async ({ page, app }) => {
      await openEditor(page, app);
      const room = darkroom(page);
      await slide(page, room.slider('light', 'darkroom_control_exposure'), 0.5);

      await room.frame(photos[0]).click();
      await expect(unsaved(page)).toBeVisible();
      await choose(page, 'cancel');
      await expect(room.frame(photos[1])).toHaveAttribute('aria-current', 'true');

      await room.root.getByRole('button', { name: 'darkroom_close', exact: true }).click();
      await expect(unsaved(page)).toBeVisible();
    });

    test('Escape closes an open menu, and an Escape just after it does not close the editor', async ({ page, app }) => {
      await openEditor(page, app);
      const room = darkroom(page);
      await page.getByTestId('darkroom-select-menu').click();
      await expect(page.getByRole('menu')).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toBeHidden();
      await expect(room.root).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(room.root).toBeVisible();
    });
  });

  test("a panel's switch turns its part off and on, and a save carries the switches", async ({ page, app, api }) => {
    await openEditor(page, app);
    const room = darkroom(page);
    const light = room.panelSwitch('light');

    await expect(light).toHaveAttribute('aria-checked', 'true');
    await light.click();
    await expect(light).toHaveAttribute('aria-checked', 'false');
    await room.panelSwitch('grain').click();
    await room.panelSwitch('grain').click();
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

  test("moves the film's strength, and its own grain in the Grain panel, like any other control, and saves them", async ({
    page,
    app,
    api,
  }) => {
    await openEditor(page, app);
    const room = darkroom(page);
    await room
      .panel('film')
      .getByRole('combobox', { name: 'darkroom_film_stock', exact: true })
      .selectOption('portra400');

    for (const [panel, key, value] of [
      ['film', 'darkroom_control_strength', 160],
      ['grain', 'darkroom_control_film_grain', 140],
    ] as const) {
      const slider = room.slider(panel, key);
      await expect(slider).toBeEnabled();
      await slide(page, slider, value);
    }
    await room.save.click();

    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photos[1].id },
      body: {
        edit: expect.objectContaining({
          parts: expect.objectContaining({
            film: expect.objectContaining({ stock: 'portra400', strength: 160, grain: 140 }),
          }),
        }),
      },
    });
    await expect(room.history.locator('[data-kind="slider"]')).toHaveCount(2);
  });

  test("sets the film's development, paper and grain, offers only what the film does, and saves them", async ({
    page,
    app,
    api,
  }) => {
    await openEditor(page, app);
    const room = darkroom(page);
    const film = room.panel('film');
    const grain = room.panel('grain');
    await film.getByRole('combobox', { name: 'darkroom_film_stock', exact: true }).selectOption('portra400');

    await page.getByTestId('darkroom-film-push').selectOption('2');
    await page.getByTestId('darkroom-film-bleach').selectOption('half');
    await page.getByTestId('darkroom-film-paper').selectOption('endura-premier');
    await slide(page, room.slider('film', 'darkroom_control_expired'), 5);
    // The film grain model's size is shown only with that model.
    await expect(room.slider('grain', 'darkroom_control_grain_size')).toHaveCount(0);
    await grain.getByTestId('darkroom-film-grain-model').selectOption('film');
    await grain.getByTestId('darkroom-film-mottle').selectOption('heavy');
    await slide(page, room.slider('grain', 'darkroom_control_grain_size'), 200);

    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photos[1].id },
      body: {
        edit: expect.objectContaining({
          parts: expect.objectContaining({
            film: expect.objectContaining({
              stock: 'portra400',
              push: 2,
              bleach: 'half',
              medium: 'endura-premier',
              expired: 5,
              grainModel: 'film',
              grainMottle: 'heavy',
              grainSize: 200,
            }),
          }),
        }),
      },
    });

    // Acros develops at −1 to +1 and is not a colour negative: Portra's push and bleach go back.
    await film.getByRole('combobox', { name: 'darkroom_film_stock', exact: true }).selectOption('acros100');
    await expect(page.getByTestId('darkroom-film-push')).toHaveValue('0');
    await expect(page.getByTestId('darkroom-film-bleach')).toBeDisabled();
    await expect(page.getByTestId('darkroom-film-bleach')).toHaveValue('off');
    await expect(room.slider('grain', 'darkroom_control_colour_grain')).toHaveCount(0);
  });

  test('the side panels do not scroll sideways', async ({ page, app }) => {
    await openEditor(page, app);
    for (const side of ['.left', '.right']) {
      const panel = page.getByTestId('darkroom').locator(`aside${side}:not(.gone)`);
      const { scroll, client } = await panel.evaluate((element) => ({
        scroll: element.scrollWidth,
        client: element.clientWidth,
      }));
      expect(scroll, side).toBeLessThanOrEqual(client);
    }
  });

  test('the toolbar names each shortcut in its tooltip, and how to see the before view', async ({ page, app }) => {
    await openEditor(page, app);
    const mode = page.getByRole('radiogroup', { name: 'darkroom_mode' });
    await expect(mode.getByRole('radio', { name: 'darkroom_crop_mode' })).toHaveAttribute(
      'title',
      'darkroom_crop_mode (R)',
    );
    await expect(mode.getByRole('radio', { name: 'darkroom_mode_masks' })).toHaveAttribute(
      'aria-keyshortcuts',
      'K / M',
    );
    const compare = page.getByRole('radiogroup', { name: 'darkroom_compare' });
    await expect(compare.getByRole('radio', { name: 'darkroom_compare_side' })).toHaveAttribute(
      'title',
      'darkroom_compare_side (Y)',
    );
    await expect(compare.getByRole('radio', { name: 'darkroom_compare_split' })).toHaveAttribute(
      'title',
      'darkroom_compare_split (⇧Y)',
    );
    await expect(compare.getByRole('radio', { name: 'darkroom_compare_edit' })).toHaveAttribute(
      'title',
      'darkroom_compare_edit · darkroom_compare_before_hint',
    );
  });

  test('says when the Lens switch is on but no profile corrects, and only the manual sliders act', async ({
    page,
    app,
  }) => {
    await openEditor(page, app);
    const lens = page.getByTestId('darkroom-lens');
    await expect(lens).toHaveAttribute('data-profile', 'none');
    await expect(page.getByTestId('darkroom-lens-none')).toBeVisible();
    await darkroom(page).panelSwitch('lens').click();
    await expect(page.getByTestId('darkroom-lens-none')).toHaveCount(0);
  });

  test('turns Film on when a film is chosen from its menu, as the film browser does', async ({ page, app }) => {
    await openEditor(page, app);
    const room = darkroom(page);

    await room.panelSwitch('film').click();
    await expect(room.panelSwitch('film')).toHaveAttribute('aria-checked', 'false');
    await room
      .panel('film')
      .getByRole('combobox', { name: 'darkroom_film_stock', exact: true })
      .selectOption('trix400');
    await expect(page.getByTestId('darkroom-stock')).toHaveAttribute('data-stock', 'trix400');
    await expect(room.panelSwitch('film')).toHaveAttribute('aria-checked', 'true');
  });

  test('keeps the Grain panel working with Film off, and saves its grain', async ({ page, app, api }) => {
    await openEditor(page, app);
    const room = darkroom(page);

    await room.panelSwitch('film').click();
    await expect(room.slider('film', 'darkroom_control_strength')).toBeDisabled();
    const amount = room.slider('grain', 'darkroom_control_amount');
    await expect(amount).toBeEnabled();
    await slide(page, amount, 40);
    await room.save.click();

    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photos[1].id },
      body: {
        edit: expect.objectContaining({
          parts: expect.objectContaining({
            film: expect.objectContaining({ enabled: false }),
            grain: expect.objectContaining({ enabled: true, amount: 40 }),
          }),
        }),
      },
    });
  });

  test('shows a refused save and the unreadable sidecar, and keeps the edit open', async ({
    page,
    app,
    api,
    logger,
  }) => {
    api.on({
      saveFotufilmEdit: () => ({
        status: 409,
        json: {
          message: 'The sidecar /photos/2026/06/20/IMG_0002.JPG.xmp is not well-formed XML, so it was not written',
          code: 'fotufilm-sidecar-unreadable',
          sidecarPath: '/photos/2026/06/20/IMG_0002.JPG.xmp',
        },
      }),
    });
    await openEditor(page, app);
    const room = darkroom(page);
    await expect(room.unreadable).toHaveCount(0);

    await room.save.click();

    await expect(room.saveError).toBeVisible();
    await room.status.click();
    await expect(room.unreadable).toHaveAttribute('title', /IMG_0002\.JPG\.xmp is not well-formed XML/);
    await expect(room.root).toHaveAttribute('data-ready', 'true');
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith(expect.objectContaining({ params: { id: photos[1].id } }));
    expect(logger.error).toHaveBeenCalledWith(/409/);
  });

  test.describe('when the server could not render the saved edit', () => {
    for (const [code, key] of [
      ['original-too-large', 'darkroom_render_original_too_large'],
      ['render-failed', 'darkroom_render_failed'],
    ] as const) {
      test(`shows ${code} in the status popover`, async ({ page, app, data }) => {
        data.setFotufilmEdits(photos[1].id, {
          ...data.getFotufilmEdits(photos[1].id),
          renderFailure: { code, message: `${code} in this test` },
        });

        await openEditor(page, app);
        await darkroom(page).status.click();

        const failure = page.getByTestId('darkroom-render-failure');
        await expect(failure).toHaveText(key);
        await expect(failure).toHaveAttribute('data-code', code);
        await expect(failure).toHaveAttribute('title', `${code} in this test`);
      });
    }

    test('shows nothing when the last render succeeded', async ({ page, app }) => {
      await openEditor(page, app);
      await expect(darkroom(page).status).toHaveCount(0);
      await expect(page.getByTestId('darkroom-render-failure')).toHaveCount(0);
    });
  });

  test('without an engine bundle, says so, shows the photo unedited and still saves', async ({ page, app, api }) => {
    await openEditor(page, app);
    const room = darkroom(page);

    await expect(room.preview).toHaveAttribute('data-engine', 'missing');
    await expect(page.getByTestId('darkroom-engine-notice')).toHaveText('darkroom_engine_missing');
    await expect(room.preview.locator('img[data-view="after"]')).toBeVisible();
    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith(expect.objectContaining({ params: { id: photos[1].id } }));
  });

  test('with a bundle of another engine version, says so and still saves', async ({ page, app, api }) => {
    await page.route('**/engine/immich-engine.js', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: 'export const ENGINE_API_VERSION = 1;' }),
    );
    await openEditor(page, app);
    const room = darkroom(page);

    await expect(room.preview).toHaveAttribute('data-engine', 'wrong-version');
    await expect(page.getByTestId('darkroom-engine-notice')).toHaveText('darkroom_engine_wrong_version');
    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith(expect.objectContaining({ params: { id: photos[1].id } }));
  });

  test('outside a secure context (plain http), says the editor needs HTTPS or localhost, loads no engine, still saves', async ({
    page,
    app,
    api,
  }) => {
    await page.addInitScript(() => Object.defineProperty(globalThis, 'isSecureContext', { value: false }));
    const loaded: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/engine/immich-engine.js')) {
        loaded.push(request.url());
      }
    });
    await openEditor(page, app);
    const room = darkroom(page);

    await expect(room.preview).toHaveAttribute('data-engine', 'insecure');
    await expect(page.getByTestId('darkroom-engine-notice')).toHaveText('darkroom_engine_insecure');
    await expect(room.preview.locator('img[data-view="after"]')).toBeVisible();
    expect(loaded).toEqual([]);
    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith(expect.objectContaining({ params: { id: photos[1].id } }));
  });

  test('compares before and after in place, split and side by side', async ({ page, app }) => {
    await openEditor(page, app);
    const room = darkroom(page);

    await page.keyboard.press('\\');
    await expect(room.preview).toHaveAttribute('data-showing', 'before');
    await page.keyboard.press('\\');
    await expect(room.preview).toHaveAttribute('data-showing', 'after');

    await page.keyboard.press('y');
    await expect(room.preview).toHaveAttribute('data-compare', 'side');
    await expect(room.preview.locator('[data-view]')).toHaveCount(2);

    await room.compare('darkroom_compare_split').click();
    await expect(room.preview).toHaveAttribute('data-compare', 'split');
    const handle = await room.splitHandle.boundingBox();
    const frame = await room.preview.boundingBox();
    await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + handle!.height / 2);
    await page.mouse.down();
    await page.mouse.move(frame!.x + frame!.width * 0.25, handle!.y + handle!.height / 2, { steps: 4 });
    await page.mouse.up();
    const moved = await room.splitHandle.boundingBox();
    expect(moved!.x).toBeLessThan(handle!.x - 50);

    await room.compare('darkroom_compare_edit').click();
    await expect(room.preview).toHaveAttribute('data-compare', 'edit');
  });

  test('Esc leaves the before view, then compare, and only then closes the editor', async ({ page, app }) => {
    await openEditor(page, app);
    const room = darkroom(page);
    await page.keyboard.press('y');
    await page.keyboard.press('\\');
    await expect(room.preview).toHaveAttribute('data-showing', 'before');
    await expect(room.preview).toHaveAttribute('data-compare', 'side');

    await page.keyboard.press('Escape');
    await expect(room.preview).toHaveAttribute('data-showing', 'after');
    await expect(room.preview).toHaveAttribute('data-compare', 'side');

    await page.keyboard.press('Escape');
    await expect(room.preview).toHaveAttribute('data-compare', 'edit');
    await expect(room.root).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(room.root).toBeHidden();
    await expect(app.viewer.media(photos[1])).toBeVisible();
  });

  test("culls the shoot with Lightroom's keys and undoes each step", async ({ page, app, api }) => {
    await openEditor(page, app);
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

  test.describe('when the server could not write the rendered copy', () => {
    for (const [code, key] of [
      ['original-too-large', 'darkroom_copy_original_too_large'],
      ['render-failed', 'darkroom_copy_failed'],
      ['copy-not-ours', 'darkroom_copy_not_ours'],
    ] as const) {
      test(`shows ${code} in the status popover`, async ({ page, app, data }) => {
        data.setFotufilmEdits(photos[1].id, {
          ...data.getFotufilmEdits(photos[1].id),
          renderedCopyFailure: { code, message: `${code} in this test` },
        });

        await openEditor(page, app);
        await darkroom(page).status.click();

        const failure = page.getByTestId('darkroom-copy-failure');
        await expect(failure).toHaveText(key);
        await expect(failure).toHaveAttribute('data-code', code);
        await expect(page.getByTestId('darkroom-render-failure')).toHaveCount(0);
      });
    }
  });

  test('says which files could not follow the original when Immich moved it', async ({ page, app, data }) => {
    const left = '/photos/2026/06/20/IMG_0002.JPG.edit.jpg';
    data.setFotufilmEdits(photos[1].id, {
      ...data.getFotufilmEdits(photos[1].id),
      followFailure: { problems: [{ file: left, reason: 'already there' }] },
    });

    await openEditor(page, app);
    await darkroom(page).status.click();

    await expect(page.getByTestId('darkroom-follow-failure').locator('[data-file]')).toHaveAttribute('data-file', left);
  });

  test('says when the rendered copy shows Camera default', async ({ page, app, data }) => {
    data.setFotufilmEdits(photos[1].id, {
      ...data.getFotufilmEdits(photos[1].id),
      renderedCopyProfileFallback: { profile: 'Adobe Standard', code: 'profile-unavailable', reason: 'no profiles' },
    });

    await openEditor(page, app);
    await darkroom(page).status.click();

    await expect(page.getByTestId('darkroom-profile-fallback-copy')).toBeVisible();
    await expect(page.getByTestId('darkroom-profile-fallback-server')).toHaveCount(0);
  });

  test("says when Immich's files were rendered without the edit's lens profile", async ({ page, app, data }) => {
    data.setFotufilmEdits(photos[1].id, {
      ...data.getFotufilmEdits(photos[1].id),
      lensFallback: {
        profile: 'Adobe (EXAMPLE 55-200mm F4-5.6 TELE)',
        used: 'built-in',
        usedName: null,
        code: 'lens-unavailable',
        reason: 'no such lens profile',
      },
    });

    await openEditor(page, app);
    await darkroom(page).status.click();

    await expect(page.getByTestId('darkroom-lens-fallback-server')).toHaveAttribute('data-used', 'built-in');
    await expect(page.getByTestId('darkroom-lens-fallback-copy')).toHaveCount(0);
  });

  test('tells the server it is open, as one session along the filmstrip', async ({ page, app, api }) => {
    await openEditor(page, app);
    const beats = () =>
      api.markFotufilmEditorPresent.calls.map(({ params, body }) => ({ id: params.id, session: body.session }));
    await expect.poll(() => beats().map(({ id }) => id)).toContain(photos[1].id);

    await page.keyboard.press('ArrowRight');

    await expect.poll(() => beats().map(({ id }) => id)).toContain(photos[2].id);
    expect(new Set(beats().map(({ session }) => session)).size).toBe(1);
  });

  test('keeps telling the server it is open, once every heartbeat', async ({ page, app, api }) => {
    await page.clock.install();
    await openEditor(page, app);
    const beats = () => api.markFotufilmEditorPresent.calls.filter(({ params }) => params.id === photos[1].id).length;
    await expect.poll(beats).toBe(1);

    await page.clock.runFor(EDITOR_HEARTBEAT_MS - 1000);
    expect(beats()).toBe(1);
    await page.clock.runFor(1000);
    await expect.poll(beats).toBe(2);
    await page.clock.runFor(EDITOR_HEARTBEAT_MS);
    await expect.poll(beats).toBe(3);
  });

  test('moves through the shoot with the arrow keys', async ({ page, app }) => {
    await openEditor(page, app);
    const room = darkroom(page);
    await expect(room.frame(photos[2])).toBeVisible();

    await page.keyboard.press('ArrowRight');
    await expect(room.frame(photos[2])).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(room.frame(photos[0])).toHaveAttribute('aria-selected', 'true');
  });

  test("the shoot is every original in the open original's folder, whatever its date, and nothing outside it", async ({
    page,
    app,
    data,
  }) => {
    const sameFolderOtherYear = factory.asset({
      originalFileName: 'IMG_0004.JPG',
      originalPath: '/photos/2026/06/20/IMG_0004.JPG',
      fileCreatedAt: '2019-01-01T12:00:00.000Z',
    });
    const sameDayOtherFolder = factory.asset({
      originalFileName: 'IMG_9999.JPG',
      originalPath: '/photos/2026/06/21/IMG_9999.JPG',
      fileCreatedAt: '2026-06-20T09:30:00.000Z',
    });
    const subfolder = factory.asset({
      originalFileName: 'IMG_0005.JPG',
      originalPath: '/photos/2026/06/20/exports/IMG_0005.JPG',
      fileCreatedAt: '2026-06-20T09:45:00.000Z',
    });
    data.addAssets([sameFolderOtherYear, sameDayOtherFolder, subfolder]);

    await openEditor(page, app);
    const room = darkroom(page);

    await expect(room.frames).toHaveCount(4);
    expect(await room.frames.evaluateAll((frames) => frames.map((frame) => frame.getAttribute('aria-label')))).toEqual([
      'IMG_0001.JPG',
      'IMG_0002.JPG',
      'IMG_0003.JPG',
      'IMG_0004.JPG',
    ]);
  });

  test("shows the film's maker and kind from the engine's film profiles", async ({ page, app }) => {
    await openEditor(page, app);
    const room = darkroom(page);

    await room
      .panel('film')
      .getByRole('combobox', { name: 'darkroom_film_stock', exact: true })
      .selectOption('velvia50');

    await expect(page.getByTestId('darkroom-stock')).toHaveAttribute('data-stock', 'velvia50');
    await expect(page.getByTestId('darkroom-stock-maker')).toHaveText('Fujifilm');
    await expect(page.getByTestId('darkroom-stock-kind')).toHaveAttribute('data-kind', 'slide');
    await expect(room.history.locator('[data-kind="film"]')).toHaveCount(1);
  });
});
