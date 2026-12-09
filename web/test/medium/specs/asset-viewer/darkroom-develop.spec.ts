import { Route } from '#lib/route.ts';
import type { MockApi } from '#test/common/dispatcher.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import {
  blockEngine,
  lastRender,
  recorded,
  regionCount,
  regionRenders,
  sent,
  useStandInEngine as serveStandInEngine,
  type Region,
} from '#test/medium/stand-in-engine.ts';
import { CURVE_MAX, FILM_HALATION_OFF, HSL_BANDS, newEdit, type Edit } from '@immich/edit-model';
import type { AssetResponseDto } from '@immich/sdk';
import type { Locator, Page } from '@playwright/test';

// Immich fork: the later develop controls in the darkroom: the curve editor, the colour mixer's
// bands, the Detail panel's 1:1 view and the Effects panel's halation. Specs about what an editor
// does to the edit block the engine and check what is saved; those about what is rendered load a
// stand-in engine that records every render it is asked for. The UI runs in the dev locale, so text
// is located by its i18n key.

/** The full-size frame the stand-in engine reports. */
const FRAME = { width: 6000, height: 4000 };
/** A film's own halation as the stand-in engine gives it, and as the sliders hold it. */
const FILM_HALATION = { amount: 3.0732, radius: 152.4, colour: 0.0349 };
const FILM_ON_SLIDERS = { amount: 3.1, radius: 152, colour: 0.03 };

/** The stand-in engine (stand-in-engine.ts) with this spec's frame and film halation. */
const useStandInEngine = (page: Page) => serveStandInEngine(page, { frame: FRAME, filmHalation: FILM_HALATION });

const ui = (page: Page) => {
  const root = page.getByTestId('darkroom');
  const panel = (name: string) => root.locator(`[data-panel="${name}"]`);
  const curve = page.getByTestId('darkroom-curve');
  const loupe = page.getByTestId('darkroom-loupe');
  return {
    root,
    panel,
    panels: root.locator('[data-panel]'),
    slider: (name: string, key: string) => panel(name).getByRole('slider', { name: key, exact: true }),
    sliders: (name: string) => panel(name).getByRole('slider'),
    radio: (name: string, key: string) => panel(name).getByRole('radio', { name: key, exact: true }),
    save: root.getByRole('button', { name: 'darkroom_save', exact: true }),
    history: page.getByTestId('darkroom-history'),
    file: root.locator('.file'),
    preview: page.getByTestId('darkroom-preview'),
    curve,
    plot: page.getByTestId('darkroom-curve-plot'),
    points: page.getByTestId('darkroom-curve-point'),
    addPoint: curve.getByRole('button', { name: 'darkroom_curve_add_point', exact: true }),
    resetCurve: curve.getByRole('button', { name: 'darkroom_curve_reset', exact: true }),
    mixer: page.getByTestId('darkroom-mixer'),
    loupe,
    loupeView: loupe.getByRole('button', { name: 'darkroom_loupe_pan', exact: true }),
    loupeToggle: page.getByTestId('darkroom-loupe-toggle'),
    loupeMarker: page.getByTestId('darkroom-loupe-marker'),
    halation: page.getByTestId('darkroom-halation'),
    useFilmHalation: page.getByTestId('darkroom-halation-clear'),
  };
};

/** Sets a range input as a drag would end: input, then change. */
const slide = async (slider: Locator, value: number) => {
  await slider.evaluate((input: HTMLInputElement, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
};

/** The curve's points as the editor holds them for the channel on show. */
const pointsOf = async (page: Page) => {
  const points = await ui(page).curve.getAttribute('data-points');
  return JSON.parse(points!) as number[][];
};
/** The curve's second point: the one the specs drag and nudge. */
const secondPoint = async (page: Page) => {
  const points = await pointsOf(page);
  return points[1];
};

/**
The whole pixel on the screen nearest a place on the curve's 0–255 square (y pointing up), and the
point of the curve that pixel is: the pointer lands on pixels, the curve on whole numbers.
*/
const onPlot = async (page: Page, x: number, y: number) => {
  const box = (await ui(page).plot.boundingBox())!;
  const screen = {
    x: Math.round(box.x + (x / CURVE_MAX) * box.width),
    y: Math.round(box.y + (1 - y / CURVE_MAX) * box.height),
  };
  const point = [
    Math.round(((screen.x - box.x) / box.width) * CURVE_MAX),
    Math.round((1 - (screen.y - box.y) / box.height) * CURVE_MAX),
  ];
  return { screen, point };
};

const regionOf = async (loupe: Locator, attribute: 'data-region' | 'data-drawn'): Promise<Region> => {
  const [x, y, width, height] = (await loupe.getAttribute(attribute))!.split(',').map(Number);
  return { x, y, width, height };
};

test.describe('darkroom develop controls', () => {
  let photos: AssetResponseDto[];
  const defaults = newEdit({ id: 'x', name: '' }).parts;

  const openEditor = async (
    page: Page,
    app: { viewer: { waitForAsset: (asset: AssetResponseDto) => Promise<void> } },
  ) => {
    await page.goto(Route.viewAsset({ id: photos[1].id }));
    await app.viewer.waitForAsset(photos[1]);
    await page.keyboard.press('e');
    await expect(ui(page).root).toHaveAttribute('data-ready', 'true');
  };

  /** Presses Save and checks the edit it sends: each part given, whole. */
  const saveAndExpect = async (page: Page, api: MockApi, parts: Partial<Edit['parts']>) => {
    const before = api.saveFotufilmEdit.calls.length;
    await ui(page).save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(before + 1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photos[1].id },
      body: { edit: expect.objectContaining({ parts: expect.objectContaining(parts) }) },
    });
  };

  test.beforeEach(({ data }) => {
    photos = ['IMG_0001.JPG', 'IMG_0002.JPG', 'IMG_0003.JPG'].map((name, index) =>
      factory.asset({
        originalFileName: name,
        originalPath: `/photos/2026/06/20/${name}`,
        fileCreatedAt: `2026-06-20T0${8 + index}:00:00.000Z`,
        width: 3000,
        height: 2000,
      }),
    );
    data.addAssets(photos);
  });

  test.describe('the curve editor', () => {
    test.beforeEach(async ({ page }) => {
      await blockEngine(page);
    });

    test('pressing on the plot adds a point and dragging moves it, down as well as up; one step, saved as the curve', async ({
      page,
      app,
      api,
    }) => {
      await openEditor(page, app);
      const room = ui(page);
      await room.plot.scrollIntoViewIfNeeded();
      expect(await pointsOf(page)).toEqual(defaults.light.curveRgb);

      const from = await onPlot(page, 102, 102);
      const to = await onPlot(page, 153, 51);
      await page.mouse.move(from.screen.x, from.screen.y);
      await page.mouse.down();
      await expect(room.points).toHaveCount(3);
      expect(await secondPoint(page)).toEqual(from.point);
      await page.mouse.move(to.screen.x, to.screen.y, { steps: 4 });
      await page.mouse.up();

      // Rightwards and down: a point goes anywhere between its neighbours.
      expect(to.point[0]).toBeGreaterThan(from.point[0]);
      expect(to.point[1]).toBeLessThan(from.point[1]);
      const bent = [[0, 0], to.point, [CURVE_MAX, CURVE_MAX]] as Edit['parts']['light']['curveRgb'];
      expect(await pointsOf(page)).toEqual(bent);
      await expect(room.history.locator('[data-kind="slider"]')).toHaveCount(1);
      await saveAndExpect(page, api, { light: { ...defaults.light, curveRgb: bent } });
    });

    test('a point stops short of its neighbours, and a double click removes it, but never one of the last two', async ({
      page,
      app,
      api,
      data,
    }) => {
      const edit = newEdit({ id: 'a', name: 'Curve' });
      edit.parts.light.curveRgb = [
        [0, 0],
        [100, 120],
        [200, 180],
        [CURVE_MAX, CURVE_MAX],
      ];
      data.setFotufilmEdits(photos[1].id, { ...data.getFotufilmEdits(photos[1].id), edits: [edit], currentId: 'a' });
      await openEditor(page, app);
      const room = ui(page);
      await room.plot.scrollIntoViewIfNeeded();
      await expect(room.points).toHaveCount(4);

      const past = await onPlot(page, 240, 60);
      await room.points.nth(1).hover();
      await page.mouse.down();
      await page.mouse.move(past.screen.x, past.screen.y, { steps: 4 });
      await page.mouse.up();
      // Dragged past the point at 200, it stops one short of it.
      expect(await secondPoint(page)).toEqual([199, past.point[1]]);

      await room.points.nth(1).dblclick();
      await expect(room.points).toHaveCount(3);
      await room.points.nth(1).dblclick();
      await expect(room.points).toHaveCount(2);
      await room.points.nth(0).dblclick();
      await expect(room.points).toHaveCount(2);

      await saveAndExpect(page, api, { light: defaults.light });
    });

    test('each channel has its own curve; the keyboard adds, nudges and removes a point without moving the filmstrip; reset straightens it', async ({
      page,
      app,
      api,
    }) => {
      await openEditor(page, app);
      const room = ui(page);
      await room.plot.scrollIntoViewIfNeeded();
      await room.radio('light', 'darkroom_curve_red').click();
      await expect(room.curve).toHaveAttribute('data-channel', 'red');
      await expect(room.resetCurve).toBeDisabled();

      await room.addPoint.focus();
      await page.keyboard.press('Enter');
      await expect(room.points).toHaveCount(3);
      expect(await secondPoint(page)).toEqual([128, 128]);

      await room.points.nth(1).focus();
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Shift+ArrowRight');
      await page.keyboard.press('ArrowLeft');
      expect(await secondPoint(page)).toEqual([137, 130]);
      // The arrows moved the point, not the shoot: the same photo is still open.
      await expect(room.file).toHaveText(photos[1].originalFileName);

      await saveAndExpect(page, api, {
        light: {
          ...defaults.light,
          curveRed: [
            [0, 0],
            [137, 130],
            [CURVE_MAX, CURVE_MAX],
          ],
        },
      });

      await room.radio('light', 'darkroom_curve_rgb').click();
      expect(await pointsOf(page)).toEqual(defaults.light.curveRgb);
      await room.radio('light', 'darkroom_curve_red').click();
      await room.points.nth(1).focus();
      await page.keyboard.press('Delete');
      await expect(room.points).toHaveCount(2);

      await room.addPoint.focus();
      await page.keyboard.press('Enter');
      await expect(room.resetCurve).toBeEnabled();
      await room.resetCurve.click();
      expect(await pointsOf(page)).toEqual(defaults.light.curveRed);
      await expect(room.resetCurve).toBeDisabled();
    });
  });

  test("the photo keeps the fitted photo's box on the stage, whatever size of frame is drawn into it", async ({
    page,
    app,
  }) => {
    await useStandInEngine(page);
    await openEditor(page, app);
    const preview = page.getByTestId('darkroom-preview');
    await expect.poll(async () => Number(await preview.getAttribute('data-frames'))).toBeGreaterThan(0);
    // The stand-in draws 4 × 3 pixel frames of a 3:2 photograph: the box is still the fitted photo's.
    const viewport = await page.getByTestId('darkroom-viewport').boundingBox();
    const photo = await page.locator('canvas[data-view="after"]').boundingBox();
    const fit = Math.min(viewport!.width / FRAME.width, viewport!.height / FRAME.height);
    expect(photo!.width).toBeCloseTo(FRAME.width * fit, 0);
    expect(photo!.height).toBeCloseTo(FRAME.height * fit, 0);
  });

  test('a frame on the GPU canvas is done once drawn: a drag reads back no scope sample, the settled frame does, and the scopes take it when it lands', async ({
    page,
    app,
  }) => {
    await serveStandInEngine(page, { frame: FRAME, filmHalation: FILM_HALATION, presentSampleMs: 1500 });
    await openEditor(page, app);
    const preview = page.getByTestId('darkroom-preview');
    const scopes = page.getByTestId('darkroom-scopes');
    await expect.poll(async () => Number(await preview.getAttribute('data-frames'))).toBeGreaterThan(0);
    // The first frame is drawn; its sample is still on the way, so the scopes wait for it.
    await expect(scopes.getByTestId('darkroom-scope-waiting')).toBeVisible();
    await expect(scopes.getByTestId('darkroom-scope-waiting')).toHaveCount(0, { timeout: 5000 });

    const { presented: opened } = await recorded(page);
    const before = opened.length;
    const slider = page
      .locator('[data-panel="light"]')
      .getByRole('slider', { name: 'darkroom_control_exposure', exact: true });
    await slider.scrollIntoViewIfNeeded();
    const box = (await slider.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    for (let step = 1; step <= 12; step++) {
      await page.mouse.move(box.x + box.width / 2 + step * 4, y);
      await page.waitForTimeout(30);
    }
    await page.mouse.up();

    await expect
      .poll(async () => {
        const { presented: frames } = await recorded(page);
        return frames.slice(before).at(-1)?.sample;
      })
      .toBe(true);
    const { presented } = await recorded(page);
    const drag = presented.slice(before, -1);
    expect(drag.length).toBeGreaterThan(0);
    expect(drag.every((frame) => !frame.sample)).toBe(true);
  });

  test('every engine session the darkroom makes is disposed once done with, and none is used after', async ({
    page,
    app,
  }) => {
    await useStandInEngine(page);
    await openEditor(page, app);
    const room = ui(page);
    const preview = page.getByTestId('darkroom-preview');
    await expect.poll(async () => Number(await preview.getAttribute('data-frames'))).toBeGreaterThan(0);

    // The 1:1 loupe's session, and a before view's.
    await room.loupeToggle.click();
    await expect(room.loupe).toHaveAttribute('data-status', 'ready');
    await page.keyboard.press('\\');
    await expect(preview).toHaveAttribute('data-showing', 'before');
    await page.keyboard.press('\\');

    // To the next photo, and away from the darkroom.
    await page.keyboard.press('ArrowRight');
    await expect(page.locator(`[data-testid="darkroom-preview"][data-asset="${photos[2].id}"]`)).toHaveAttribute(
      'data-engine',
      'ready',
    );
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(room.root).toHaveCount(0);

    await expect
      .poll(async () => {
        const { sessions } = await recorded(page);
        return sessions.made.filter((id) => !sessions.disposed.includes(id));
      })
      .toEqual([]);
    const { sessions } = await recorded(page);
    expect(sessions.made.length).toBeGreaterThanOrEqual(4);
    expect(sessions.usedAfterDisposal).toBe(0);
  });

  test('a slider that does nothing until another is set says so, and stops once it is', async ({ page, app }) => {
    await useStandInEngine(page);
    await openEditor(page, app);
    const detail = page.locator('[data-panel="detail"]');
    const masking = detail
      .getByRole('slider', { name: 'darkroom_control_masking', exact: true })
      .locator('xpath=ancestor::label[1]');
    await expect(masking).toHaveAttribute('data-waiting', 'darkroom_control_amount');
    await expect(masking).toHaveAttribute('title', 'darkroom_waits_for');

    await detail
      .getByRole('slider', { name: 'darkroom_control_amount', exact: true })
      .evaluate((input: HTMLInputElement) => {
        input.value = '40';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    await expect(masking).not.toHaveAttribute('data-waiting');
  });

  test('the scopes say they wait for the first frame, then show clipping beneath every scope but the vectorscope', async ({
    page,
    app,
  }) => {
    await serveStandInEngine(page, { frame: FRAME, filmHalation: FILM_HALATION, openMs: 2500 });
    await openEditor(page, app);
    const scopes = page.getByTestId('darkroom-scopes');
    await expect(scopes.getByTestId('darkroom-scope-waiting')).toBeVisible();
    await expect(scopes.getByTestId('darkroom-scope-clipping')).toHaveCount(0);

    await expect(scopes.getByTestId('darkroom-scope-waiting')).toHaveCount(0, { timeout: 15_000 });
    await expect(scopes.getByTestId('darkroom-scope-clipping')).toBeVisible();
    await scopes.getByRole('radio', { name: 'darkroom_scope_vectorscope' }).click();
    await expect(scopes.getByTestId('darkroom-scope-clipping')).toHaveCount(0);
    await scopes.getByRole('radio', { name: 'darkroom_scope_waveform' }).click();
    await expect(scopes.getByTestId('darkroom-scope-clipping')).toBeVisible();
  });

  test.describe('the colour mixer', () => {
    test("shows Lightroom's eight bands for hue, saturation and luminance, each with its own values, and renders and saves them", async ({
      page,
      app,
      api,
    }) => {
      await useStandInEngine(page);
      await openEditor(page, app);
      const room = ui(page);
      const bands = HSL_BANDS.map((band) => `darkroom_band_${band}`);
      const bandSliders = room.mixer.getByRole('slider');

      await expect(room.mixer).toHaveAttribute('data-axis', 'hue');
      expect(
        await bandSliders.evaluateAll((inputs) => inputs.map((input) => input.getAttribute('aria-label'))),
      ).toEqual(bands);
      await slide(room.slider('colour', 'darkroom_band_red'), 20);

      await room.radio('colour', 'darkroom_mixer_saturation').click();
      await expect(room.mixer).toHaveAttribute('data-axis', 'saturation');
      await expect(room.slider('colour', 'darkroom_band_red')).toHaveValue('0');
      await slide(room.slider('colour', 'darkroom_band_orange'), -30);

      await room.radio('colour', 'darkroom_mixer_luminance').click();
      await slide(room.slider('colour', 'darkroom_band_blue'), 15);

      await room.radio('colour', 'darkroom_mixer_hue').click();
      await expect(room.slider('colour', 'darkroom_band_red')).toHaveValue('20');

      await expect
        .poll(() => sent(page, 'frame', (request) => request.hsl))
        .toMatchObject({ enabled: true, hue: { red: 20 }, saturation: { orange: -30 }, luminance: { blue: 15 } });
      await saveAndExpect(page, api, {
        colour: { ...defaults.colour, hueRed: 20, saturationOrange: -30, luminanceBlue: 15 },
      });
    });

    test("black and white shows the mix in the bands' place, keeps HSL's values, and goes off with the Colour panel", async ({
      page,
      app,
      api,
    }) => {
      await useStandInEngine(page);
      await openEditor(page, app);
      const room = ui(page);
      await slide(room.slider('colour', 'darkroom_band_red'), 20);

      await room.radio('colour', 'darkroom_treatment_black_and_white').click();
      await expect(room.mixer).toHaveAttribute('data-axis', 'mix');
      await expect(room.radio('colour', 'darkroom_mixer_hue')).toHaveCount(0);
      await expect(room.mixer.getByRole('slider')).toHaveCount(HSL_BANDS.length);
      await expect(room.slider('colour', 'darkroom_band_red')).toHaveValue('0');
      await slide(room.slider('colour', 'darkroom_band_green'), 40);

      await expect
        .poll(() => sent(page, 'frame', (request) => request.blackAndWhite))
        .toMatchObject({ enabled: true, green: 40 });
      await saveAndExpect(page, api, {
        colour: { ...defaults.colour, hueRed: 20, blackAndWhite: true, mixGreen: 40 },
      });

      await room.panel('colour').getByRole('switch').click();
      await expect.poll(() => sent(page, 'frame', (request) => request.blackAndWhite.enabled)).toBe(false);

      await room.panel('colour').getByRole('switch').click();
      await room.radio('colour', 'darkroom_treatment_colour').click();
      await expect(room.mixer).toHaveAttribute('data-axis', 'hue');
      await expect(room.slider('colour', 'darkroom_band_red')).toHaveValue('20');
    });
  });

  test.describe('the 1:1 detail preview', () => {
    test.beforeEach(async ({ page }) => {
      await useStandInEngine(page);
    });

    /** The region a view of the 1:1 view's size shows at the frame's centre. */
    const centred = async (page: Page): Promise<Region> => {
      const box = (await ui(page).loupeView.boundingBox())!;
      const ratio = await page.evaluate(() => devicePixelRatio);
      const width = Math.round(box.width * ratio);
      const height = Math.round(box.height * ratio);
      return {
        x: Math.round(FRAME.width / 2 - width / 2),
        y: Math.round(FRAME.height / 2 - height / 2),
        width,
        height,
      };
    };

    test("draws a region of the full-size frame, one pixel to one, with the edit's own request, and again when sharpening moves", async ({
      page,
      app,
    }) => {
      await openEditor(page, app);
      const room = ui(page);
      await room.loupeToggle.click();
      await expect(room.loupe).toHaveAttribute('data-status', 'ready');
      await expect(room.loupe).toHaveAttribute('data-frame', `${FRAME.width}x${FRAME.height}`);

      const region = await centred(page);
      expect(await regionOf(room.loupe, 'data-region')).toEqual(region);
      expect(await regionOf(room.loupe, 'data-drawn')).toEqual(region);
      const first = await lastRender(page, 'region');
      expect(first?.region).toEqual(region);
      // The 1:1 view and the preview render one request.
      expect(first?.request).toEqual(await sent(page, 'frame', (whole) => whole));
      // The frame the region lies in is that request's: what a crop leaves, once there are crops.
      const { frameRequests } = await recorded(page);
      expect(frameRequests.at(-1)).toEqual(first?.request);

      await slide(room.slider('detail', 'darkroom_control_amount'), 80);
      await slide(room.slider('detail', 'darkroom_control_luminance'), 35);

      await expect
        .poll(async () => {
          const last = await lastRender(page, 'region');
          return [last?.request.sharpening.amount, last?.request.noiseReduction.luminance, last?.region];
        })
        .toEqual([80, 35, region]);
    });

    test('dragging it pans across the frame, rendering when the drag ends and not on the way', async ({
      page,
      app,
    }) => {
      await openEditor(page, app);
      const room = ui(page);
      await room.loupeToggle.click();
      await expect(room.loupe).toHaveAttribute('data-status', 'ready');
      const start = await centred(page);
      const ratio = await page.evaluate(() => devicePixelRatio);
      const box = (await room.loupeView.boundingBox())!;
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const moves = 12;
      const before = await regionCount(page);

      await page.mouse.move(middle.x, middle.y);
      await page.mouse.down();
      await page.mouse.move(middle.x - 60, middle.y + 24, { steps: moves });
      await page.mouse.up();

      // The photo follows the pointer: dragged left and down, the view shows what was right and up.
      const moved = { ...start, x: start.x + 60 * ratio, y: start.y - 24 * ratio };
      expect(await regionOf(room.loupe, 'data-region')).toEqual(moved);
      await expect.poll(() => regionOf(room.loupe, 'data-drawn')).toEqual(moved);
      const after = await regionRenders(page);
      // One render when the drag ends, and one more only where the pointer rested: never one a move.
      expect(after.length - before).toBeLessThan(moves / 2);
      expect(after.at(-1)?.region).toEqual(moved);
    });

    test('steps aside while split, side by side or the before view shows, and comes back after', async ({
      page,
      app,
    }) => {
      await openEditor(page, app);
      const room = ui(page);
      await room.loupeToggle.click();
      await expect(room.loupe).toBeVisible();

      for (const key of ['y', 'Shift+Y', '\\']) {
        await page.keyboard.press(key);
        await expect(room.loupe, `with ${key}`).toHaveCount(0);
        await page.keyboard.press(key);
        await expect(room.loupe, `after ${key}`).toBeVisible();
      }
    });

    test('is closed until a Detail control is used, which opens it', async ({ page, app }) => {
      await openEditor(page, app);
      const room = ui(page);
      await expect(room.loupe).toHaveCount(0);
      await expect(room.loupeToggle).toHaveAttribute('aria-pressed', 'false');

      await slide(room.slider('detail', 'darkroom_control_amount'), 50);

      await expect(room.loupe).toHaveAttribute('data-status', 'ready');
      await expect(room.loupeToggle).toHaveAttribute('aria-pressed', 'true');
    });

    test('a detail change is drawn in it first, and in the preview once it has', async ({ page, app }) => {
      await openEditor(page, app);
      const room = ui(page);
      await room.loupeToggle.click();
      await expect(room.loupe).toHaveAttribute('data-status', 'ready');
      await page.evaluate(() => ((globalThis as unknown as { __engine: { delay: number } }).__engine.delay = 400));
      const before = await recorded(page).then(({ renders }) => renders.length);

      await slide(room.slider('detail', 'darkroom_control_luminance'), 45);

      await expect
        .poll(() =>
          recorded(page).then(({ renders }) =>
            renders
              .slice(before)
              .filter((render) => render.request.noiseReduction.luminance === 45)
              .map((render) => (render.region === null ? 'preview' : 'loupe')),
          ),
        )
        .toEqual(['loupe', 'preview']);
    });

    test('its marker on the photo places it', async ({ page, app }) => {
      await openEditor(page, app);
      const room = ui(page);
      await room.loupeToggle.click();
      await expect(room.loupe).toHaveAttribute('data-status', 'ready');
      const start = await regionOf(room.loupe, 'data-region');
      const marker = (await room.loupeMarker.boundingBox())!;

      await page.mouse.move(marker.x + marker.width / 2, marker.y + marker.height / 2);
      await page.mouse.down();
      await page.mouse.move(marker.x + marker.width / 2 + 80, marker.y + marker.height / 2 + 30, { steps: 4 });
      await page.mouse.up();

      // Right and down on the photo: the loupe looks further right and down, and the photo did not zoom.
      await expect.poll(() => regionOf(room.loupe, 'data-drawn').then(({ x }) => x)).toBeGreaterThan(start.x);
      expect(await regionOf(room.loupe, 'data-region').then(({ y }) => y)).toBeGreaterThan(start.y);
      await expect(page.getByTestId('darkroom-viewport')).toHaveAttribute('data-zoom', 'fit');
    });

    test('does not draw a render that a newer one has overtaken', async ({ page, app }) => {
      await openEditor(page, app);
      const room = ui(page);
      await room.loupeToggle.click();
      await expect(room.loupe).toHaveAttribute('data-status', 'ready');
      // Settled, as the panel's first layout may ask for a second region: the region wanted is drawn
      // and no render has been asked for since the last look.
      let renders = -1;
      await expect
        .poll(
          async () => {
            const [drawn, wanted, count] = await Promise.all([
              regionOf(room.loupe, 'data-drawn'),
              regionOf(room.loupe, 'data-region'),
              regionCount(page),
            ]);
            const settled = JSON.stringify(drawn) === JSON.stringify(wanted) && count === renders;
            renders = count;
            return settled;
          },
          { intervals: [300] },
        )
        .toBe(true);
      const start = await regionOf(room.loupe, 'data-region');
      const drawnBefore = Number(await room.loupe.getAttribute('data-frames'));
      await page.evaluate(() => ((globalThis as unknown as { __engine: { delay: number } }).__engine.delay = 1000));

      // Two pans in quick succession: the first render is still running when the second is asked for.
      await room.loupeView.focus();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      const final = await regionOf(room.loupe, 'data-region');
      expect(final.x).toBeGreaterThan(start.x);

      await expect.poll(() => regionOf(room.loupe, 'data-drawn')).toEqual(final);
      // Both were rendered, one after the other, but only the one still wanted was drawn.
      expect(Number(await room.loupe.getAttribute('data-frames'))).toBe(drawnBefore + 1);
      await expect(room.file).toHaveText(photos[1].originalFileName);
    });

    test('while a grid stage needs the whole frame, it draws its region from the whole frame scaled up, and says so', async ({
      page,
      app,
    }) => {
      await openEditor(page, app);
      const room = ui(page);
      await room.loupeToggle.click();
      await expect(room.loupe).toHaveAttribute('data-status', 'ready');
      await page.evaluate(
        () => ((globalThis as unknown as { __engine: { wholeFrame: boolean } }).__engine.wholeFrame = true),
      );
      const wholeBefore = await recorded(page).then(
        ({ renders }) => renders.filter((render) => render.region === null).length,
      );

      await slide(room.slider('detail', 'darkroom_control_amount'), 70);

      await expect(room.loupe).toHaveAttribute('data-status', 'scaled');
      await expect(room.loupe.getByText('darkroom_loupe_scaled')).toBeVisible();
      // The region was asked for, refused, and drawn from a whole frame rendered for it.
      expect(await sent(page, 'region', (request) => request.sharpening.amount)).toBe(70);
      const whole = await recorded(page).then(({ renders }) => renders.filter((render) => render.region === null));
      expect(whole.length).toBeGreaterThan(wholeBefore);
      expect(whole.at(-1)?.request.sharpening.amount).toBe(70);
      expect(await regionOf(room.loupe, 'data-drawn')).toEqual(await regionOf(room.loupe, 'data-region'));
    });

    test('once the engine has built the grids from the whole frame, it draws at one to one again', async ({
      page,
      app,
    }) => {
      await openEditor(page, app);
      const room = ui(page);
      await room.loupeToggle.click();
      await expect(room.loupe).toHaveAttribute('data-status', 'ready');
      await page.evaluate(() =>
        Object.assign((globalThis as unknown as { __engine: object }).__engine, { wholeFrame: true, gridsAfter: 500 }),
      );

      await slide(room.slider('detail', 'darkroom_control_amount'), 70);

      await expect(room.loupe).toHaveAttribute('data-status', 'scaled');
      await expect(room.loupe).toHaveAttribute('data-status', 'ready');
      // The region asked for again once the grids were built, with the same request.
      const regions = await regionRenders(page);
      expect(regions.at(-1)?.request.sharpening.amount).toBe(70);
    });
  });

  test.describe('the Grade panel', () => {
    test.beforeEach(async ({ page }) => {
      await blockEngine(page);
    });

    test("its sliders are as long as every other panel's, one to a row", async ({ page, app }) => {
      await openEditor(page, app);
      const room = ui(page);
      const exposure = (await room.slider('light', 'darkroom_control_exposure').boundingBox())!;
      const grade = room.sliders('grade');
      await grade.first().scrollIntoViewIfNeeded();

      const widths = await grade.evaluateAll((sliders) =>
        sliders.map((slider) => slider.getBoundingClientRect().width),
      );
      expect(widths.length).toBeGreaterThan(3);
      for (const width of widths) {
        expect(width).toBeGreaterThan(exposure.width * 0.9);
      }
    });
  });

  test.describe('the Effects panel', () => {
    test.beforeEach(async ({ page }) => {
      await useStandInEngine(page);
    });

    test('comes after Grain; its halation works with Film off, and its vignette takes a style', async ({
      page,
      app,
      api,
    }) => {
      await openEditor(page, app);
      const room = ui(page);
      expect(await room.panels.evaluateAll((panels) => panels.map((panel) => panel.dataset.panel).slice(-2))).toEqual([
        'grain',
        'effects',
      ]);
      await expect(room.halation).toHaveAttribute('data-source', 'none');

      await slide(room.slider('effects', 'darkroom_control_halation_amount'), 12);
      await slide(room.slider('effects', 'darkroom_control_post_crop_vignette_amount'), -30);
      await page.getByTestId('darkroom-vignette-style').selectOption('paint-overlay');

      await expect(room.halation).toHaveAttribute('data-source', 'own');
      await expect
        .poll(async () => {
          const request = await sent(page, 'frame', (whole) => whole);
          return [request?.film.stock, request?.effects, request?.vignette.amount, request?.vignette.style];
        })
        .toEqual([null, { enabled: true, halation: { amount: 12, radius: 150, colour: 0 } }, -30, 'paint-overlay']);
      await saveAndExpect(page, api, {
        effects: {
          ...defaults.effects,
          ownHalation: true,
          halationAmount: 12,
          vignetteAmount: -30,
          vignetteStyle: 'paint-overlay',
        },
      });
    });

    test("with a film set, halation starts from the film's values, then stands in for the film's own until it is given back", async ({
      page,
      app,
      api,
    }) => {
      await openEditor(page, app);
      const room = ui(page);
      const halationOf = async () => {
        const request = await sent(page, 'frame', (whole) => whole);
        return [request?.film.halation, request?.effects.halation];
      };

      await room
        .panel('film')
        .getByRole('combobox', { name: 'darkroom_film_stock', exact: true })
        .selectOption('portra400');
      await expect(room.halation).toHaveAttribute('data-source', 'film');
      await expect(room.slider('effects', 'darkroom_control_halation_amount')).toHaveValue(
        String(FILM_ON_SLIDERS.amount),
      );
      await expect(room.slider('effects', 'darkroom_control_radius')).toHaveValue(String(FILM_ON_SLIDERS.radius));
      await expect(room.slider('effects', 'darkroom_control_halo_colour')).toHaveValue(String(FILM_ON_SLIDERS.colour));
      // Untouched, nothing of ours is sent: the film renders its own halation.
      await expect.poll(halationOf).toEqual([0, { amount: 0, radius: 150, colour: 0 }]);

      await slide(room.slider('effects', 'darkroom_control_radius'), 300);

      await expect(room.halation).toHaveAttribute('data-source', 'own');
      await expect.poll(halationOf).toEqual([FILM_HALATION_OFF, { ...FILM_ON_SLIDERS, radius: 300 }]);
      await expect(room.history.locator('[data-kind="slider"]')).toHaveCount(1);
      await saveAndExpect(page, api, {
        effects: {
          ...defaults.effects,
          ownHalation: true,
          halationAmount: FILM_ON_SLIDERS.amount,
          halationRadius: 300,
          halationColour: FILM_ON_SLIDERS.colour,
        },
      });

      await room.useFilmHalation.click();

      await expect(room.halation).toHaveAttribute('data-source', 'film');
      await expect.poll(halationOf).toEqual([0, { amount: 0, radius: 150, colour: 0 }]);
      await saveAndExpect(page, api, { effects: defaults.effects });
    });
  });
});
