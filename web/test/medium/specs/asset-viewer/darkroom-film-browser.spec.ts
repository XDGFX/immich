import { ENGINE_API_VERSION } from '#lib/engine/engine.ts';
import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { STOCKS, newEdit, type EngineRequest } from '@immich/edit-model';
import type { AssetResponseDto } from '@immich/sdk';
import type { Page } from '@playwright/test';

// Immich fork: the film browser. Specs about what the photo shows load a stand-in engine that
// records each request with the name of the image it was rendered from: the original for the main
// preview, `preview` for a thumbnail. The UI runs in the dev locale, so text is located by its key.

const fakeEngine = `
  globalThis.__engine = { requests: [] };
  export const ENGINE_API_VERSION = ${ENGINE_API_VERSION};
  export const stocks = async () => [];
  export const openOriginal = async (file) => ({ name: file.name });
  export const asShotWhite = () => null;
  export const orientation = () => 1;
  export const frameSize = () => ({ width: 3000, height: 2000 });
  export const validRegion = async () => [[0, 0], [1, 0], [1, 1], [0, 1]];
  export const filmHalation = async () => ({ amount: 0, radius: 150, colour: 0 });
  export const createSession = () => ({});
  export const setCameraProfile = async () => {};
  export const render = async (session, image, request) => {
    globalThis.__engine.requests.push({ image: image.name, request });
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 3;
    return { canvas, pixels: new Uint8ClampedArray(48), width: 4, height: 3, backend: 'simd' };
  };
`;

/** A generated 1×1 PNG, standing in for a maker's logo. */
const logo = new Uint8Array(
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64'),
);

/** The bundle's entry, with any query the dev server adds; not the editor's own src/lib/engine/. */
const ENGINE_ENTRY = /\/engine\/immich-engine\.js(\?.*)?$/;

type Recorded = { image: string; request: EngineRequest }[];
const recorded = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { __engine?: { requests: Recorded } }).__engine?.requests ?? []);
/** The film of the last frame the main preview asked for. */
const previewFilm = async (page: Page, original: string) => {
  const requests = await recorded(page);
  return requests.findLast((entry) => entry.image === original)?.request.film;
};

const useFakeEngine = (page: Page) =>
  page.route(ENGINE_ENTRY, (route) => route.fulfill({ contentType: 'text/javascript', body: fakeEngine }));

const blockEngine = (page: Page) =>
  page.route(ENGINE_ENTRY, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: "throw new Error('No engine in this test');" }),
  );

const ui = (page: Page) => {
  const root = page.getByTestId('darkroom');
  const browser = page.getByTestId('darkroom-film-browser');
  return {
    root,
    browser,
    current: page.getByTestId('darkroom-stock'),
    stock: (id: string) => browser.locator(`[data-stock="${id}"]`),
    tiles: browser.locator('.grid [data-stock]'),
    section: (maker: string) => browser.locator(`section[data-maker="${maker}"]`),
    search: browser.getByRole('searchbox', { name: 'darkroom_film_browser_search' }),
    kind: (key: string) => browser.getByRole('radio', { name: key, exact: true }),
    save: root.getByRole('button', { name: 'darkroom_save', exact: true }),
    history: page.getByTestId('darkroom-history').locator('li'),
  };
};

/** Ids in one order, whatever order they were found in. */
const sorted = (ids: (string | undefined)[]) => ids.map(String).toSorted((a, b) => a.localeCompare(b));

/** The stocks the browser shows, sorted. */
const shownStocks = async (page: Page) => {
  const stocks = await ui(page).tiles.evaluateAll((tiles) => tiles.map((tile) => (tile as HTMLElement).dataset.stock));
  return sorted(stocks);
};

const makers = [...new Set(Object.values(STOCKS).map((stock) => stock.maker))];
const defaults = newEdit({ id: 'x', name: '' }).parts;

test.describe('darkroom film browser', () => {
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

  test.beforeEach(({ data }) => {
    photo = factory.asset({
      originalFileName: 'IMG_0001.JPG',
      originalPath: '/photos/2026/06/20/IMG_0001.JPG',
      width: 3000,
      height: 2000,
    });
    data.addAssets([photo]);
  });

  test('opens from the Film panel; each maker is headed by its logo, or its name when the server has none', async ({
    page,
    app,
    api,
    logger,
  }) => {
    await blockEngine(page);
    api.on({
      getFotufilmMakerLogo: ({ params }) =>
        params.slug === 'kodak'
          ? { body: logo, contentType: 'image/png' }
          : { status: 404, json: { message: 'Not found', statusCode: 404 } },
    });
    await openEditor(page, app);
    const room = ui(page);

    await room.current.click();

    await expect(room.browser).toBeVisible();
    await expect(room.browser.locator('section')).toHaveCount(makers.length);
    await expect(room.section('Kodak').locator('h4')).toHaveAttribute('data-logo', 'image');
    await expect(room.section('Kodak').locator('h4 img')).toHaveJSProperty('naturalWidth', 1);
    await expect(room.browser.locator('h4[data-logo="text"]')).toHaveCount(makers.length - 1);
    await expect(room.section('Ilford').locator('h4')).toHaveText('Ilford');
    expect(api.getFotufilmMakerLogo).toHaveBeenCalledWith({ params: { slug: 'kodak' } });
    expect(api.getFotufilmMakerLogo).toHaveBeenCalledWith({ params: { slug: 'ilford' } });
    // Each maker shows every stock it makes, in two columns, the photo through it a placeholder without an engine.
    await expect(room.section('Kodak').locator('[data-stock]')).toHaveCount(
      Object.values(STOCKS).filter((stock) => stock.maker === 'Kodak').length,
    );
    await expect(room.stock('portra400').locator('[data-thumb]')).toHaveAttribute('data-thumb', 'none');
    expect(logger.error).toHaveBeenCalledWith(/404/);
  });

  test('the kind filter and the search narrow the stocks', async ({ page, app, api }) => {
    await blockEngine(page);
    api.on({ getFotufilmMakerLogo: () => ({ body: logo, contentType: 'image/png' }) });
    await openEditor(page, app);
    const room = ui(page);
    await room.current.click();
    await expect(room.tiles).toHaveCount(Object.keys(STOCKS).length);

    await room.kind('darkroom_film_browser_slide').click();
    const slides = Object.values(STOCKS).filter((stock) => stock.kind === 'slide');
    await expect(room.tiles).toHaveCount(slides.length);
    expect(await shownStocks(page)).toEqual(sorted(slides.map((stock) => stock.id)));

    await room.search.fill('kodachrome');
    const kodachromes = slides.filter((stock) => stock.name.toLowerCase().includes('kodachrome'));
    expect(kodachromes.length).toBeGreaterThan(1);
    await expect(room.tiles).toHaveCount(kodachromes.length);
    expect(await shownStocks(page)).toEqual(sorted(kodachromes.map((stock) => stock.id)));

    await room.kind('darkroom_film_browser_black_and_white').click();
    await expect(room.tiles).toHaveCount(0);
    await expect(page.getByTestId('darkroom-film-browser-empty')).toBeVisible();
  });

  test('hovering a stock previews it on the photo, leaving restores the edit, and Esc closes the browser first', async ({
    page,
    app,
    api,
  }) => {
    await useFakeEngine(page);
    api.on({ getFotufilmMakerLogo: () => ({ body: logo, contentType: 'image/png' }) });
    await openEditor(page, app);
    const room = ui(page);
    await expect.poll(() => previewFilm(page, photo.originalFileName)).toMatchObject({ stock: null });
    await room.current.click();

    await room.stock('velvia50').hover();
    await expect
      .poll(() => previewFilm(page, photo.originalFileName))
      .toMatchObject({ stock: 'velvia50', enabled: true });
    // Its thumbnail is this photo, small, through the stock.
    await expect(room.stock('velvia50').locator('[data-thumb]')).toHaveAttribute('data-thumb', 'ready');
    const requests = await recorded(page);
    expect(requests.some((entry) => entry.image === 'preview' && entry.request.film.stock === 'velvia50')).toBe(true);

    await room.browser.getByRole('heading', { level: 3 }).hover();
    await expect.poll(() => previewFilm(page, photo.originalFileName)).toMatchObject({ stock: null });

    await room.stock('velvia50').hover();
    await expect.poll(() => previewFilm(page, photo.originalFileName)).toMatchObject({ stock: 'velvia50' });
    await page.keyboard.press('Escape');
    await expect(room.browser).toHaveCount(0);
    await expect(room.root).toHaveAttribute('data-ready', 'true');
    await expect.poll(() => previewFilm(page, photo.originalFileName)).toMatchObject({ stock: null });
    await expect(room.history).toHaveCount(1);
  });

  test('clicking a stock chooses it as one step and closes the browser; Save keeps it', async ({ page, app, api }) => {
    await useFakeEngine(page);
    api.on({ getFotufilmMakerLogo: () => ({ body: logo, contentType: 'image/png' }) });
    await openEditor(page, app);
    const room = ui(page);
    await room.current.click();

    await room.stock('portra400').click();

    await expect(room.browser).toHaveCount(0);
    await expect(room.current).toHaveAttribute('data-stock', 'portra400');
    await expect(room.history.last()).toHaveAttribute('data-kind', 'film');
    await expect(room.history).toHaveCount(2);
    await expect.poll(() => previewFilm(page, photo.originalFileName)).toMatchObject({ stock: 'portra400' });

    await room.save.click();
    await expect.poll(() => api.saveFotufilmEdit.calls.length).toBe(1);
    expect(api.saveFotufilmEdit).toHaveBeenCalledWith({
      params: { id: photo.id },
      body: {
        edit: expect.objectContaining({
          parts: { ...defaults, film: { ...defaults.film, stock: 'portra400', enabled: true } },
        }),
      },
    });
  });

  test('"No film" takes the stock away', async ({ page, app, api, data }) => {
    await blockEngine(page);
    api.on({ getFotufilmMakerLogo: () => ({ body: logo, contentType: 'image/png' }) });
    const edit = newEdit({ id: 'a', name: 'Velvia 50 · 4 Dec 2026' });
    edit.parts.film.stock = 'velvia50';
    data.setFotufilmEdits(photo.id, { ...data.getFotufilmEdits(photo.id), edits: [edit], currentId: 'a' });
    await openEditor(page, app);
    const room = ui(page);
    await room.current.click();
    await expect(room.stock('velvia50')).toHaveAttribute('aria-pressed', 'true');

    await room.stock('').click();

    await expect(room.current).toHaveAttribute('data-stock', '');
    await expect(room.history.last()).toHaveAttribute('data-kind', 'film');
  });
});
