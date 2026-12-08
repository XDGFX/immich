import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { sent, useStandInEngine } from '#test/medium/stand-in-engine.ts';
import { ENGINE_REQUEST_VERSION, MASK_LIMITS, newEdit, newMask, type Mask, type MaskComp } from '@immich/edit-model';
import type { AssetResponseDto } from '@immich/sdk';
import type { Locator, Page, TestType } from '@playwright/test';

// Immich fork: masking mode in the darkroom. The browser engine is blocked, so the photo is Immich's
// own preview and these specs check what the mode does to the edit and what it shows, through the
// attributes the stage and the list carry, not pixels. The UI runs in the dev locale, so text is
// located by its i18n key.

type Brush = Extract<MaskComp, { kind: 'brush' }>;
type Radial = Extract<MaskComp, { kind: 'radial' }>;
type Api = (typeof test extends TestType<infer T, infer W> ? T & W : never)['api'];

const masking = (page: Page) => {
  const root = page.getByTestId('darkroom');
  const panel = page.getByTestId('darkroom-masks');
  const stage = page.getByTestId('darkroom-mask-stage');
  return {
    root,
    panel,
    stage,
    surface: page.getByTestId('darkroom-mask-surface'),
    overlay: page.getByTestId('darkroom-mask-overlay'),
    mode: (key: 'darkroom_develop' | 'darkroom_mode_masks') => root.getByRole('radio', { name: key, exact: true }),
    tool: (name: string) => panel.locator(`[data-tool="${name}"]`),
    tools: panel.locator('[data-tool]'),
    newMask: panel.getByRole('button', { name: 'darkroom_mask_new', exact: true }),
    masks: panel.locator('[data-mask]'),
    components: panel.locator('[data-component]'),
    marks: panel.getByTestId('darkroom-mask-operation'),
    settings: page.getByTestId('darkroom-mask-settings'),
    slider: (key: string) => page.getByTestId('darkroom-mask-sliders').getByRole('slider', { name: key, exact: true }),
    guide: page.getByTestId('darkroom-mask-guide'),
    handle: (name: string) => stage.locator(`[data-handle="${name}"]`),
    menu: (item: string) => panel.getByRole('menuitem', { name: item, exact: true }),
    save: root.getByRole('button', { name: 'darkroom_save', exact: true }),
    history: page.getByTestId('darkroom-history'),
  };
};

/** Drags across the photo between two points given as fractions of it, with modifiers held throughout. */
const drag = async (
  page: Page,
  from: [number, number],
  to: [number, number],
  { keys = [] as string[], steps = 6 } = {},
) => {
  const box = (await masking(page).surface.boundingBox())!;
  const at = ([x, y]: [number, number]) => [box.x + box.width * x, box.y + box.height * y] as const;
  for (const key of keys) {
    await page.keyboard.down(key);
  }
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at(to), { steps });
  await page.mouse.up();
  for (const key of [...keys].reverse()) {
    await page.keyboard.up(key);
  }
};

/** Sets a range input as a drag would end: input, then change. */
const slide = async (slider: Locator, value: number) => {
  await slider.evaluate((input: HTMLInputElement, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
};

/**
Saves, and gives the masks the save carried. The SDK's edit type does not know the masks part
until it is regenerated; the mock API keeps the edit as it was sent.
*/
const savedMasks = async (page: Page, api: Api) => {
  const before = api.saveFotufilmEdit.calls.length;
  await masking(page).save.click();
  await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(before + 1);
  expect(api.saveFotufilmEdit).toHaveBeenCalledWith(expect.objectContaining({ body: expect.anything() }));
  return (api.saveFotufilmEdit.calls.at(-1)!.body as { edit: { parts: { masks: Mask[] } } }).edit.parts.masks;
};

const brushSize = async (page: Page) => Number(await masking(page).stage.getAttribute('data-brush-size'));
const brushFeather = async (page: Page) => Number(await masking(page).stage.getAttribute('data-brush-feather'));

test.describe('darkroom masking mode', () => {
  let photo: AssetResponseDto;

  const openEditor = async (
    page: Page,
    app: { viewer: { waitForAsset: (asset: AssetResponseDto) => Promise<void> } },
  ) => {
    await page.goto(Route.viewAsset({ id: photo.id }));
    await app.viewer.waitForAsset(photo);
    await page.keyboard.press('e');
    await expect(masking(page).root).toHaveAttribute('data-ready', 'true');
  };

  /** Enters masking mode with a key and waits for the stage to find the photo. */
  const enter = async (page: Page, key = 'k') => {
    await page.keyboard.press(key);
    await expect(masking(page).surface).toBeVisible();
  };

  test.beforeEach(async ({ page, data }) => {
    await page.route('**/engine/**', (route) =>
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

  test('the tool row: K and M enter the mode, each tool answers to the key on its button, and the key in hand puts it down', async ({
    page,
    app,
  }) => {
    await openEditor(page, app);
    const room = masking(page);
    await expect(room.mode('darkroom_develop')).toHaveAttribute('aria-checked', 'true');
    await expect(room.panel).toHaveCount(0);

    await page.keyboard.press('k');
    await expect(room.mode('darkroom_mode_masks')).toHaveAttribute('aria-checked', 'true');
    await expect(room.tool('brush')).toHaveAttribute('aria-pressed', 'true');
    await expect(room.stage).toHaveAttribute('data-tool', 'brush');

    expect(await room.tools.evaluateAll((tools) => tools.map((tool) => (tool as HTMLElement).dataset.tool))).toEqual([
      'brush',
      'eraser',
      'linear',
      'radial',
    ]);
    // Every tool's button names its key, and that key picks it.
    for (const name of ['eraser', 'linear', 'radial', 'brush']) {
      const label = (await room.tool(name).locator('kbd').textContent())!;
      await page.keyboard.press(label.replace('⇧', 'Shift+'));
      await expect(room.tool(name), `${label} picks ${name}`).toHaveAttribute('aria-pressed', 'true');
      await expect(room.tools.and(page.locator('[aria-pressed="true"]'))).toHaveCount(1);
    }

    await page.keyboard.press('k');
    await expect(room.stage).toHaveAttribute('data-tool', '');
    await expect(room.tools.and(page.locator('[aria-pressed="true"]'))).toHaveCount(0);

    // N, the key on the new-mask button, makes an empty mask.
    await expect(room.newMask.locator('kbd')).toHaveText('N');
    await page.keyboard.press('n');
    await expect(room.masks).toHaveCount(1);
    await room.newMask.click();
    await expect(room.masks).toHaveCount(2);

    await room.mode('darkroom_develop').click();
    await expect(room.panel).toHaveCount(0);
    await page.keyboard.press('m');
    await expect(room.tool('linear')).toHaveAttribute('aria-pressed', 'true');
  });

  test('the brush paints one smooth stroke into a new mask, and the save carries it', async ({ page, app, api }) => {
    await openEditor(page, app);
    const room = masking(page);
    await enter(page);

    await drag(page, [0.2, 0.3], [0.6, 0.5], { steps: 12 });

    await expect(room.masks).toHaveCount(1);
    await expect(room.components).toHaveCount(1);
    await expect(room.components).toHaveAttribute('data-kind', 'brush');
    await expect(room.history.locator('[data-kind="mask"]')).toHaveCount(1);

    const [mask] = await savedMasks(page, api);
    expect(mask).toMatchObject({ visible: true, amount: 100, adj: {} });
    const [stroke] = (mask.comps[0] as Brush).strokes;
    expect(mask.comps[0]).toMatchObject({ kind: 'brush', op: 'add', invert: false });
    expect((mask.comps[0] as Brush).strokes).toHaveLength(1);
    expect(stroke.erase).toBe(false);
    // One path through the points the pointer passed, in fractions of the photo: not a dab per move.
    expect(stroke.pts.length).toBeGreaterThan(4);
    expect(stroke.pts[0].x).toBeCloseTo(0.2, 2);
    expect(stroke.pts[0].y).toBeCloseTo(0.3, 2);
    expect(stroke.pts.at(-1)!.x).toBeCloseTo(0.6, 2);
    expect(stroke.pts.at(-1)!.y).toBeCloseTo(0.5, 2);
    expect(stroke.size).toBe(await brushSize(page));
  });

  test('the eraser: Alt with the brush erases, and erasing a mask with no brush subtracts a new one', async ({
    page,
    app,
    api,
  }) => {
    await openEditor(page, app);
    const room = masking(page);
    await enter(page);
    await drag(page, [0.2, 0.3], [0.6, 0.3]);

    // Alt held shows the eraser in hand, and lets go of it again.
    await page.keyboard.down('Alt');
    await expect(room.stage).toHaveAttribute('data-erasing', 'true');
    await expect(room.tool('eraser')).toHaveAttribute('aria-pressed', 'true');
    await expect(room.settings).toHaveAttribute('data-settings', 'eraser');
    await page.keyboard.up('Alt');
    await expect(room.stage).toHaveAttribute('data-erasing', 'false');
    await expect(room.tool('brush')).toHaveAttribute('aria-pressed', 'true');

    await drag(page, [0.3, 0.25], [0.3, 0.35], { keys: ['Alt'] });
    await expect(room.components).toHaveCount(1);

    // A second mask holding only a gradient: the eraser has no brush to erase from.
    await page.keyboard.press('n');
    await page.keyboard.press('m');
    await drag(page, [0.5, 0.2], [0.5, 0.7]);
    await expect(room.components).toHaveCount(1);
    await page.keyboard.press('e');
    await drag(page, [0.4, 0.4], [0.6, 0.4]);
    await expect(room.components).toHaveCount(2);

    const [painted, graded] = await savedMasks(page, api);
    expect((painted.comps[0] as Brush).strokes.map((stroke) => stroke.erase)).toEqual([false, true]);
    expect(graded.comps.map(({ kind, op }) => ({ kind, op }))).toEqual([
      { kind: 'linear', op: 'add' },
      { kind: 'brush', op: 'subtract' },
    ]);
    expect((graded.comps[1] as Brush).strokes.map((stroke) => stroke.erase)).toEqual([false]);
  });

  test("modifiers: Alt subtracts and Shift-Alt intersects a new gradient, and a component's mark cycles its operation", async ({
    page,
    app,
    api,
  }) => {
    await openEditor(page, app);
    const room = masking(page);
    await enter(page, 'm');

    await drag(page, [0.5, 0.1], [0.5, 0.5]);
    // A placed gradient puts the tool down.
    await expect(room.stage).toHaveAttribute('data-tool', '');
    await page.keyboard.press('Shift+M');
    await page.keyboard.down('Alt');
    await expect(room.stage).toHaveAttribute('data-operation', 'subtract');
    await page.keyboard.up('Alt');
    await drag(page, [0.5, 0.5], [0.7, 0.7], { keys: ['Alt'] });
    await page.keyboard.press('m');
    await drag(page, [0.2, 0.5], [0.8, 0.5], { keys: ['Alt', 'Shift'] });

    const operations = () =>
      room.components.evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.operation));
    expect(await operations()).toEqual(['add', 'subtract', 'intersect']);

    // The first component always adds and has no mark to press.
    await expect(room.marks).toHaveCount(2);
    await room.marks.first().click();
    expect(await operations()).toEqual(['add', 'intersect', 'intersect']);
    await room.marks.first().click();
    expect(await operations()).toEqual(['add', 'add', 'intersect']);

    const [mask] = await savedMasks(page, api);
    expect(mask.comps.map(({ kind, op }) => ({ kind, op }))).toEqual([
      { kind: 'linear', op: 'add' },
      { kind: 'radial', op: 'add' },
      { kind: 'linear', op: 'intersect' },
    ]);
  });

  test('the brush in hand: scroll resizes it, Shift-scroll feathers it, the brackets step it, and the eraser keeps its own', async ({
    page,
    app,
  }) => {
    await openEditor(page, app);
    const room = masking(page);
    await enter(page);
    const box = (await room.surface.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByTestId('darkroom-mask-cursor')).toBeVisible();
    const size = await brushSize(page);
    const feather = await brushFeather(page);

    await page.mouse.wheel(0, -120);
    await expect.poll(() => brushSize(page)).toBeGreaterThan(size);
    const grown = await brushSize(page);
    await page.mouse.wheel(0, 120);
    // In proportion: the same scroll back is the same share, so it returns to where it was.
    await expect.poll(() => brushSize(page)).toBeCloseTo(size, 0);
    expect(await brushFeather(page)).toBe(feather);

    await page.keyboard.down('Shift');
    await page.mouse.wheel(0, 200);
    await page.keyboard.up('Shift');
    await expect.poll(() => brushFeather(page)).toBeLessThan(feather);
    expect(await brushSize(page)).toBeCloseTo(size, 0);

    const before = await brushSize(page);
    await page.keyboard.press(']');
    await expect.poll(() => brushSize(page)).toBeGreaterThan(before);
    await page.keyboard.press('[');
    await page.keyboard.press('[');
    await expect.poll(() => brushSize(page)).toBeLessThan(before);

    // The settings under the row are the tool in hand's.
    await page.keyboard.press(']');
    await page.keyboard.press(']');
    await page.keyboard.press(']');
    const brush = await brushSize(page);
    expect(brush).not.toBe(size);
    await expect(room.settings.locator('[data-setting="size"]')).toHaveValue(String(brush));
    await page.keyboard.press('e');
    await expect(room.settings).toHaveAttribute('data-settings', 'eraser');
    expect(await brushSize(page)).toBe(size);
    expect(await brushFeather(page)).toBe(feather);
    expect(grown).toBeGreaterThan(size);
  });

  test('a gradient keeps its overlay up once drawn, though its tool is put down, until a slider moves', async ({
    page,
    app,
  }) => {
    await openEditor(page, app);
    const room = masking(page);
    await enter(page, 'm');
    await expect(page.getByTestId('darkroom-mask-hint')).toBeVisible();
    await drag(page, [0.2, 0.3], [0.6, 0.7]);
    await expect(page.getByTestId('darkroom-mask-hint')).toHaveCount(0);
    const first = (await room.masks.first().getAttribute('data-mask'))!;
    await expect(room.tool('linear')).toHaveAttribute('aria-pressed', 'false');
    await expect(room.stage).toHaveAttribute('data-overlay', first);

    await slide(room.slider('darkroom_control_exposure'), 0.5);
    await expect(room.stage).toHaveAttribute('data-overlay', '');
  });

  test('the overlay rules: up with a tool on an undeveloped mask, down when the tool is put down or a slider moves, shown for a hovered thumbnail or pin, O and Shift-O', async ({
    page,
    app,
  }) => {
    await openEditor(page, app);
    const room = masking(page);
    await enter(page);
    await expect(room.stage).toHaveAttribute('data-overlay', '');

    await drag(page, [0.2, 0.3], [0.6, 0.3]);
    const first = (await room.masks.first().getAttribute('data-mask'))!;
    await expect(room.stage).toHaveAttribute('data-overlay', first);
    await expect(room.overlay).toBeVisible();
    await expect(room.stage).toHaveAttribute('data-overlay-colour', '#e0533d');
    await expect(room.stage).toHaveAttribute('data-overlay-opacity', '0.5');
    await expect(room.overlay).toHaveCSS('opacity', '0.5');

    // Putting the tool down takes it away; picking it up again brings it back.
    await page.keyboard.press('k');
    await expect(room.stage).toHaveAttribute('data-overlay', '');
    await expect(room.overlay).toHaveCount(0);
    await page.keyboard.press('k');
    await expect(room.stage).toHaveAttribute('data-overlay', first);

    // A slider moved takes it away, and the mask is developed from then on.
    await slide(room.slider('darkroom_control_exposure'), 0.5);
    await expect(room.stage).toHaveAttribute('data-overlay', '');
    await page.keyboard.press('k');
    await page.keyboard.press('k');
    await expect(room.stage).toHaveAttribute('data-tool', 'brush');
    await expect(room.stage).toHaveAttribute('data-overlay', '');

    // Hovering a thumbnail shows that mask.
    await room.masks.first().getByTestId('darkroom-mask-thumb').hover();
    await expect(room.stage).toHaveAttribute('data-overlay', first);
    await room.newMask.hover();
    await expect(room.stage).toHaveAttribute('data-overlay', '');

    // O flips it; Shift-O cycles the colour.
    await page.keyboard.press('o');
    await expect(room.stage).toHaveAttribute('data-overlay', first);
    await page.keyboard.press('o');
    await expect(room.stage).toHaveAttribute('data-overlay', '');
    const colours = [];
    for (let turn = 0; turn < 4; turn++) {
      await page.keyboard.press('Shift+O');
      colours.push(await room.stage.getAttribute('data-overlay-colour'));
    }
    expect(colours).toEqual(['#4fbf6a', '#4f86e0', '#f2f2f2', '#e0533d']);

    // Hovering another mask's pin shows that mask, not the selected one.
    await page.keyboard.press('n');
    await page.keyboard.press('m');
    await drag(page, [0.5, 0.6], [0.5, 0.9]);
    await expect(room.masks).toHaveCount(2);
    const second = (await room.masks.nth(1).getAttribute('data-mask'))!;
    await expect(room.stage).toHaveAttribute('data-overlay', second);
    await room.stage.locator(`[data-pin="${first}"]`).hover();
    await expect(room.stage).toHaveAttribute('data-overlay', first);
  });

  test('gradients: three guide lines for a linear, handles for a radial drawn from its centre, Shift for a circle, all clipped to the photo', async ({
    page,
    app,
    api,
  }) => {
    await openEditor(page, app);
    const room = masking(page);
    await enter(page, 'm');

    await drag(page, [0.5, 0.2], [0.5, 0.6]);
    await expect(room.guide).toHaveAttribute('data-kind', 'linear');
    await expect(room.guide.locator('line')).toHaveCount(3);
    for (const handle of ['linear-a', 'linear-b', 'linear-rotate', 'move']) {
      await expect(room.handle(handle)).toHaveCount(1);
    }
    // The guides are drawn inside a surface that is exactly the photo and cuts off what leaves it.
    const photoBox = (await page.locator('[data-view="after"]').boundingBox())!;
    const surfaceBox = (await room.surface.boundingBox())!;
    for (const edge of ['x', 'y', 'width', 'height'] as const) {
      expect(surfaceBox[edge]).toBeCloseTo(photoBox[edge], 0);
    }
    await expect(room.surface).toHaveCSS('overflow', 'hidden');

    await page.keyboard.press('n');
    await page.keyboard.press('Shift+M');
    await drag(page, [0.4, 0.5], [0.6, 0.55], { keys: ['Shift'] });
    await expect(room.guide).toHaveAttribute('data-kind', 'radial');
    await expect(room.guide.locator('ellipse')).toHaveCount(2);
    for (const handle of ['radial-x', 'radial-y', 'radial-rotate', 'radial-feather', 'move']) {
      await expect(room.handle(handle)).toHaveCount(1);
    }

    const [linear, circle] = await savedMasks(page, api);
    expect(linear.comps[0]).toMatchObject({ kind: 'linear' });
    const gradient = linear.comps[0] as Extract<MaskComp, { kind: 'linear' }>;
    expect(gradient.a.y).toBeCloseTo(0.2, 2);
    expect(gradient.b.y).toBeCloseTo(0.6, 2);

    const drawn = circle.comps[0] as Radial;
    // From the centre: the drag's start is the centre, its reach the radius.
    expect(drawn.c.x).toBeCloseTo(0.4, 2);
    expect(drawn.c.y).toBeCloseTo(0.5, 2);
    expect(drawn.rx).toBeCloseTo(0.2, 2);
    // A circle on a 3:2 photo: the same length each way is a larger share of the shorter edge.
    expect(drawn.ry / drawn.rx).toBeCloseTo(photo.width! / photo.height!, 1);

    // The resize handle on the ellipse's own axis changes that radius alone.
    const handle = (await room.handle('radial-x').boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + surfaceBox.width * 0.1, handle.y + handle.height / 2, {
      steps: 4,
    });
    await page.mouse.up();
    // One step each: the linear gradient with its mask, the new mask, the radial gradient, the resize.
    await expect(room.history.locator('[data-kind="mask"]')).toHaveCount(4);
    const afterResize = await savedMasks(page, api);
    const resized = afterResize[1].comps[0] as Radial;
    expect(resized.rx).toBeCloseTo(drawn.rx + 0.1, 2);
    expect(resized.ry).toBe(drawn.ry);
    expect(resized.c).toEqual(drawn.c);
  });

  test('the list: a mask shows and hides, and its menu renames, duplicates, inverts and deletes it; Amount rests at 100 and the local sliders save', async ({
    page,
    app,
    api,
  }) => {
    await openEditor(page, app);
    const room = masking(page);
    await enter(page, 'm');
    await drag(page, [0.5, 0.2], [0.5, 0.6]);
    const row = room.masks.first();

    await expect(room.slider('darkroom_control_amount')).toHaveValue('100');
    expect(
      await page
        .getByTestId('darkroom-mask-sliders')
        .locator('[data-group]')
        .evaluateAll((groups) => groups.map((group) => (group as HTMLElement).dataset.group)),
    ).toEqual(['light', 'colour', 'effects', 'detail']);
    await slide(room.slider('darkroom_control_amount'), 60);
    await slide(room.slider('darkroom_control_exposure'), -0.75);
    await slide(room.slider('darkroom_mask_dehaze'), 25);

    await row.getByRole('switch', { name: 'darkroom_mask_show', exact: true }).click();
    await expect(row).toHaveAttribute('data-visible', 'false');

    await row.getByRole('button', { name: 'darkroom_mask_menu', exact: true }).click();
    await room.menu('darkroom_mask_rename').click();
    await row.getByRole('textbox', { name: 'darkroom_mask_rename', exact: true }).fill('Sky');
    await page.keyboard.press('Enter');
    await expect(row.locator('.name').first()).toHaveText('Sky');

    await row.getByRole('button', { name: 'darkroom_mask_menu', exact: true }).click();
    await room.menu('darkroom_mask_invert').click();
    await expect(room.components).toHaveAttribute('data-inverted', 'true');

    await row.getByRole('button', { name: 'darkroom_mask_menu', exact: true }).click();
    await room.menu('darkroom_mask_duplicate').click();
    await expect(room.masks).toHaveCount(2);

    const [sky, copy] = await savedMasks(page, api);
    expect(sky).toMatchObject({ name: 'Sky', visible: false, amount: 60, adj: { exposure: -0.75, dehaze: 25 } });
    expect(sky.comps[0]).toMatchObject({ kind: 'linear', invert: true });
    expect(copy).toMatchObject({ visible: false, amount: 60, adj: sky.adj });
    expect(copy.id).not.toBe(sky.id);
    expect(copy.comps[0].id).not.toBe(sky.comps[0].id);

    await room.masks.nth(1).getByRole('button', { name: 'darkroom_mask_menu', exact: true }).click();
    await room.menu('darkroom_mask_delete').click();
    await expect(room.masks).toHaveCount(1);
    const kept = await savedMasks(page, api);
    expect(kept.map((mask) => mask.id)).toEqual([sky.id]);
  });

  test('Esc puts the tool down, then leaves masking mode, then closes; undo takes back a stroke', async ({
    page,
    app,
  }) => {
    await openEditor(page, app);
    const room = masking(page);
    await enter(page);
    await drag(page, [0.2, 0.3], [0.6, 0.3]);
    await expect(room.masks).toHaveCount(1);

    await page.keyboard.press('ControlOrMeta+z');
    await expect(room.masks).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(room.masks).toHaveCount(1);

    await page.keyboard.press('Escape');
    await expect(room.stage).toHaveAttribute('data-tool', '');
    await expect(room.mode('darkroom_mode_masks')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(room.mode('darkroom_develop')).toHaveAttribute('aria-checked', 'true');
    await expect(room.root).toBeVisible();
    // The mask is unsaved: closing asks first.
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'darkroom_unsaved_discard', exact: true }).click();
    await expect(room.root).toHaveCount(0);
  });

  test("the preview renders the edit's masks: those that select and change something, with Amount applied", async ({
    page,
    app,
    data,
  }) => {
    await useStandInEngine(page);
    const gradient = {
      kind: 'linear',
      op: 'add',
      invert: false,
      a: { x: 0.5, y: 0.1 },
      b: { x: 0.5, y: 0.6 },
    } as const;
    const edit = newEdit({ id: 'a', name: 'Masked' });
    edit.parts.masks = [
      { ...newMask({ id: 'm1', name: 'Sky' }), amount: 50, adj: { exposure: 1 }, comps: [{ id: 'c1', ...gradient }] },
      {
        ...newMask({ id: 'm2', name: 'Hidden' }),
        visible: false,
        adj: { exposure: 1 },
        comps: [{ id: 'c2', ...gradient }],
      },
      { ...newMask({ id: 'm3', name: 'At rest' }), comps: [{ id: 'c3', ...gradient }] },
    ];
    data.setFotufilmEdits(photo.id, { ...data.getFotufilmEdits(photo.id), edits: [edit], currentId: 'a' });

    await openEditor(page, app);

    await expect
      .poll(() => sent(page, 'frame', (request) => request.masks))
      .toEqual([{ adjustments: { exposure: 0.5 }, comps: [gradient] }]);
    expect(await sent(page, 'frame', (request) => request.requestVersion)).toBe(ENGINE_REQUEST_VERSION);
  });

  test('an edit that holds all the masks the engine takes makes no more, and says so', async ({ page, app, data }) => {
    const edit = newEdit({ id: 'a', name: 'Full' });
    edit.parts.masks = Array.from({ length: MASK_LIMITS.masks }, (_, index) =>
      newMask({ id: `m${index}`, name: `Mask ${index + 1}` }),
    );
    data.setFotufilmEdits(photo.id, { ...data.getFotufilmEdits(photo.id), edits: [edit], currentId: 'a' });
    await openEditor(page, app);
    await enter(page);
    const room = masking(page);
    const limit = page.getByTestId('darkroom-mask-limit');
    await expect(room.masks).toHaveCount(MASK_LIMITS.masks);
    await expect(limit).toHaveCount(0);

    await page.keyboard.press('n');

    await expect(limit).toHaveAttribute('data-limit', 'masks');
    await expect(room.masks).toHaveCount(MASK_LIMITS.masks);
  });
});
