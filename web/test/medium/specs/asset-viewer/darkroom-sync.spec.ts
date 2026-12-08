import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { SYNC_LEAVES, SYNC_UNTICKED, defaultSyncLeaves, type SyncLeaf } from '@immich/edit-model';
import {
  FotufilmSyncStatus,
  FotufilmSyncTargetState,
  type AssetResponseDto,
  type FotufilmSyncResponseDto,
} from '@immich/sdk';
import type { Page } from '@playwright/test';

// Immich fork: selecting frames in the darkroom's filmstrip and syncing the open photo's edit onto
// them. The server's sync job is mocked: specs move it on by pushing `on_fotufilm_sync` events.

const darkroom = (page: Page) => {
  const root = page.getByTestId('darkroom');
  const filmstrip = page.getByTestId('darkroom-filmstrip');
  const dialog = page.getByTestId('darkroom-sync-dialog');
  return {
    root,
    filmstrip,
    dialog,
    frame: (asset: AssetResponseDto) => filmstrip.locator(`[data-asset="${asset.id}"]`),
    selected: () =>
      filmstrip
        .locator('[data-asset][aria-selected="true"]')
        .evaluateAll((frames) => frames.map((frame) => (frame as HTMLElement).dataset.asset)),
    syncButton: page.getByTestId('darkroom-sync'),
    selectMenu: page.getByTestId('darkroom-select-menu'),
    pick: (choice: string) => page.locator(`[data-pick="${choice}"]`),
    // The film's fields are leaves of the film node; every other leaf is a node of its own.
    part: (leaf: SyncLeaf) =>
      dialog.locator(leaf.startsWith('film.') ? `[data-leaf="${leaf}"]` : `[data-node="${leaf}"]`),
    filmNode: dialog.locator('[data-node="film"]'),
    edited: page.getByTestId('darkroom-sync-edited'),
    confirm: dialog.getByRole('button', { name: 'darkroom_sync_confirm', exact: true }),
    status: page.getByTestId('darkroom-sync-status'),
    toast: page.getByTestId('darkroom-sync-toast'),
    cancel: page.getByTestId('darkroom-sync-status').getByRole('button', { name: 'darkroom_sync_cancel', exact: true }),
    undo: page.getByTestId('darkroom-sync-toast').getByRole('button', { name: 'darkroom_sync_undo', exact: true }),
    syncSteps: page.getByTestId('darkroom-history').locator('[data-kind="sync"]'),
    slider: (panel: string, key: string) =>
      root.locator(`[data-panel="${panel}"]`).getByRole('slider', { name: key, exact: true }),
  };
};

/** Sets a range input as a drag would end: input, then change. */
const slide = async (slider: ReturnType<ReturnType<typeof darkroom>['slider']>, value: number) => {
  await slider.evaluate((input: HTMLInputElement, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
};

const folder = '/photos/2026/07/04';

/** Five originals in one folder; the second is opened and so is the source. */
const shoot = () =>
  [
    { isFavorite: true, isEdited: true, rating: 4 },
    { isFavorite: false, isEdited: false, rating: null },
    { isFavorite: false, isEdited: false, rating: 3 },
    { isFavorite: false, isEdited: true, rating: 1 },
    { isFavorite: true, isEdited: false, rating: null },
  ].map(({ isFavorite, isEdited, rating }, index) => {
    const name = `IMG_000${index + 1}.JPG`;
    return factory.asset({
      originalFileName: name,
      originalPath: `${folder}/${name}`,
      isFavorite,
      isEdited,
      exifInfo: { rating },
      width: 3000,
      height: 2000,
    });
  });

test.describe('darkroom sync', () => {
  let photos: AssetResponseDto[];
  let source: AssetResponseDto;

  const openEditor = async (
    page: Page,
    app: { viewer: { waitForAsset: (asset: AssetResponseDto) => Promise<void> } },
  ) => {
    await page.goto(Route.viewAsset({ id: source.id }));
    // The last sync's parts are remembered in this browser; each test starts without them.
    await page.evaluate(() => {
      const remembered = Object.keys(localStorage).filter((key) => key.startsWith('darkroom-sync-parts:'));
      for (const key of remembered) {
        localStorage.removeItem(key);
      }
    });
    await app.viewer.waitForAsset(source);
    await page.keyboard.press('e');
    const room = darkroom(page);
    await expect(room.root).toHaveAttribute('data-ready', 'true');
    await expect(room.frame(photos[4])).toBeVisible();
    return room;
  };

  /** Ids in one order, whatever order they were found in. */
  const sorted = (found: string[]) => found.toSorted((a, b) => a.localeCompare(b));
  const ids = (...assets: AssetResponseDto[]) => sorted(assets.map((asset) => asset.id));
  const selectedIds = async (room: ReturnType<typeof darkroom>) => {
    const selected = await room.selected();
    return sorted(selected);
  };

  /** Starts a sync to the given frames with the dialog's parts, and returns it as the server has it. */
  const startSync = async (
    page: Page,
    room: ReturnType<typeof darkroom>,
    api: { startFotufilmSync: { calls: unknown[] } },
    data: { getFotufilmSyncs: () => FotufilmSyncResponseDto[] },
    targets: AssetResponseDto[],
  ) => {
    for (const target of targets) {
      await room.frame(target).click({ modifiers: ['ControlOrMeta'] });
    }
    await page.keyboard.press('ControlOrMeta+Shift+s');
    await room.confirm.click();
    await expect.poll(() => api.startFotufilmSync.calls.length).toBeGreaterThan(0);
    await expect(room.status).toBeVisible();
    return data.getFotufilmSyncs()[0];
  };

  test.beforeEach(async ({ page, data }) => {
    // Only the engine bundle: under the dev server `/src/lib/engine/` is the app's own source.
    await page.route('**/engine/immich-engine.js', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: "throw new Error('No engine in this test');" }),
    );
    photos = shoot();
    source = photos[1];
    data.addAssets(photos);
  });

  test('selects frames by click, ⌘-click, ⇧-click and ⌘A; the open photo stays selected as the source', async ({
    page,
    app,
  }) => {
    const room = await openEditor(page, app);
    await expect.poll(() => selectedIds(room)).toEqual(ids(source));
    await expect(room.syncButton).toBeDisabled();
    await expect(room.syncButton).toHaveAttribute('title', 'darkroom_sync_needs_selection');

    // The range runs from the open photo, the anchor until a frame is clicked.
    await room.frame(photos[3]).click({ modifiers: ['Shift'] });
    await expect.poll(() => selectedIds(room)).toEqual(ids(source, photos[2], photos[3]));
    await expect(room.syncButton).toBeEnabled();
    await expect(room.frame(source)).toHaveAttribute('aria-current', 'true');

    await room.frame(photos[2]).click({ modifiers: ['ControlOrMeta'] });
    await expect.poll(() => selectedIds(room)).toEqual(ids(source, photos[3]));
    // ⌘-clicking the open photo keeps it: it is the source.
    await room.frame(source).click({ modifiers: ['ControlOrMeta'] });
    await expect.poll(() => selectedIds(room)).toEqual(ids(source, photos[3]));

    // ⌘-click moved the anchor to the frame clicked.
    await room.frame(photos[0]).click({ modifiers: ['Shift'] });
    await expect.poll(() => selectedIds(room)).toEqual(ids(photos[0], source, photos[2], photos[3]));

    await room.frame(photos[0]).click();
    await expect(room.frame(photos[0])).toHaveAttribute('aria-current', 'true');
    await expect(room.root).toHaveAttribute('data-ready', 'true');
    await expect.poll(() => selectedIds(room)).toEqual(ids(photos[0]));

    await page.keyboard.press('ControlOrMeta+a');
    await expect.poll(() => selectedIds(room)).toEqual(ids(...photos));
  });

  test('the select menu picks favourites, rated ★3 and up, unedited, none and all, keeping the source', async ({
    page,
    app,
  }) => {
    const room = await openEditor(page, app);
    const pick = async (choice: string) => {
      await room.selectMenu.click();
      await room.pick(choice).click();
    };

    await pick('favourites');
    await expect.poll(() => selectedIds(room)).toEqual(ids(photos[0], source, photos[4]));
    await pick('rated');
    await expect.poll(() => selectedIds(room)).toEqual(ids(photos[0], source, photos[2]));
    await pick('unedited');
    await expect.poll(() => selectedIds(room)).toEqual(ids(source, photos[2], photos[4]));
    await pick('none');
    await expect.poll(() => selectedIds(room)).toEqual(ids(source));
    await pick('all');
    await expect.poll(() => selectedIds(room)).toEqual(ids(...photos));
  });

  test('⇧⌘S opens the checklist with crop and masks unticked, counts the edited targets, and starts the sync with the ticked parts and the edit as shown', async ({
    page,
    app,
    api,
  }) => {
    const room = await openEditor(page, app);
    await slide(room.slider('light', 'darkroom_control_exposure'), 1.5);
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+Shift+s');
    await expect(room.dialog).toBeVisible();

    for (const leaf of SYNC_LEAVES) {
      await (SYNC_UNTICKED.includes(leaf)
        ? expect(room.part(leaf)).not.toBeChecked()
        : expect(room.part(leaf)).toBeChecked());
    }
    await expect(room.filmNode).toBeChecked();
    // Two of the four targets already have edits.
    await expect(room.edited).toHaveAttribute('data-edited', '2');

    await room.part('film.grain').uncheck();
    await expect.poll(() => room.filmNode.evaluate((box: HTMLInputElement) => box.indeterminate)).toBe(true);
    await room.confirm.click();

    await expect.poll(() => api.startFotufilmSync.calls.length).toBe(1);
    expect(api.startFotufilmSync).toHaveBeenCalledWith({
      body: {
        sourceId: source.id,
        assetIds: [photos[0].id, photos[2].id, photos[3].id, photos[4].id],
        parts: defaultSyncLeaves().filter((leaf) => leaf !== 'film.grain'),
        edit: expect.objectContaining({
          parts: expect.objectContaining({ light: expect.objectContaining({ exposure: 1.5 }) }),
        }),
      },
    });
    await expect(room.dialog).toBeHidden();
  });

  test('the checklist says how many targets have only a Lightroom edit, which the sync would save as an edit', async ({
    page,
    app,
    api,
    data,
  }) => {
    const settings = { values: { HasSettings: 'True', Exposure2012: '+0.50' }, lists: {}, structs: {} };
    // An unedited frame of the shoot that Lightroom has edited.
    const unedited = photos.find((photo) => photo.id !== source.id && !photo.isEdited)!;
    data.setFotufilmEdits(unedited.id, {
      ...data.getFotufilmEdits(unedited.id),
      lightroom: [{ source: 'IMG.xmp', kind: 'sidecar', digest: 'crs-0123456789abcdef', changed: false, settings }],
    });
    const room = await openEditor(page, app);
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+Shift+s');
    await expect(room.dialog).toBeVisible();

    await expect(page.getByTestId('darkroom-sync-lightroom')).toHaveAttribute('data-count', '1');
    // Only the targets Immich does not show as edited are asked about.
    const asked = photos.filter((photo) => photo.id !== source.id && !photo.isEdited).map((photo) => photo.id);
    expect(api.previewFotufilmSync).toHaveBeenCalledWith({ body: { assetIds: asked } });
  });

  test('progress marks each target and the status line; a finished sync is one history entry, and its Undo toast reverses it and removes the entry', async ({
    page,
    app,
    api,
    data,
  }) => {
    const room = await openEditor(page, app);
    const sync = await startSync(page, room, api, data, [photos[0], photos[2]]);
    expect(api.startFotufilmSync).toHaveBeenCalledWith({
      body: expect.objectContaining({ sourceId: source.id, assetIds: [photos[0].id, photos[2].id] }),
    });
    await expect(room.frame(photos[0])).toHaveAttribute('data-sync', 'queued');
    await expect(room.status).toHaveAttribute('data-total', '2');
    await expect(room.status).toHaveAttribute('data-done', '0');

    const push = (next: FotufilmSyncResponseDto) => api.emit('on_fotufilm_sync', data.setFotufilmSync(next));
    const target = (asset: AssetResponseDto, state: FotufilmSyncTargetState) => ({ assetId: asset.id, state });

    push({
      ...sync,
      targets: [
        target(photos[0], FotufilmSyncTargetState.Rendering),
        target(photos[2], FotufilmSyncTargetState.Queued),
      ],
    });
    await expect(room.frame(photos[0])).toHaveAttribute('data-sync', 'rendering');
    push({
      ...sync,
      done: 1,
      targets: [target(photos[0], FotufilmSyncTargetState.Done), target(photos[2], FotufilmSyncTargetState.Rendering)],
    });
    await expect(room.status).toHaveAttribute('data-done', '1');
    await expect(room.frame(photos[0])).toHaveAttribute('data-sync', 'done');
    await expect(room.frame(photos[2])).toHaveAttribute('data-sync', 'rendering');
    await expect(room.syncSteps).toHaveCount(0);

    const fetchesBefore = api.getAssetsByOriginalPath.calls.length;
    push({
      ...sync,
      status: FotufilmSyncStatus.Finished,
      done: 2,
      targets: [target(photos[0], FotufilmSyncTargetState.Done), target(photos[2], FotufilmSyncTargetState.Done)],
    });
    await expect(room.toast).toHaveAttribute('data-status', 'finished');
    await expect(room.status).toBeHidden();
    await expect(room.syncSteps).toHaveCount(1);
    // The synced frames' thumbnails and edited marks are fetched again.
    await expect.poll(() => api.getAssetsByOriginalPath.calls.length).toBeGreaterThan(fetchesBefore);

    const fetchesBeforeUndo = api.getAssetsByOriginalPath.calls.length;
    await room.undo.click();
    await expect.poll(() => api.undoFotufilmSync.calls.length).toBe(1);
    expect(api.undoFotufilmSync).toHaveBeenCalledWith({ params: { id: sync.id } });
    await expect(room.syncSteps).toHaveCount(0);
    await expect(room.toast).toHaveAttribute('data-status', 'undone');
    await expect(room.frame(photos[0])).not.toHaveAttribute('data-sync');

    // The server answers "undoing", then sends "undone" once every target is back: the shoot is fetched again.
    push({
      ...sync,
      status: FotufilmSyncStatus.Undone,
      done: 2,
      targets: [target(photos[0], FotufilmSyncTargetState.Undone), target(photos[2], FotufilmSyncTargetState.Undone)],
    });
    await expect.poll(() => api.getAssetsByOriginalPath.calls.length).toBeGreaterThan(fetchesBeforeUndo);
  });

  test('⌘Z undoes a finished sync from the history, and ⇧⌘Z starts the same sync again', async ({
    page,
    app,
    api,
    data,
  }) => {
    const room = await openEditor(page, app);
    const sync = await startSync(page, room, api, data, [photos[3]]);
    api.emit(
      'on_fotufilm_sync',
      data.setFotufilmSync({
        ...sync,
        status: FotufilmSyncStatus.Finished,
        done: 1,
        targets: [{ assetId: photos[3].id, state: FotufilmSyncTargetState.Done }],
      }),
    );
    await expect(room.syncSteps).toHaveCount(1);

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => api.undoFotufilmSync.calls.length).toBe(1);
    expect(api.undoFotufilmSync).toHaveBeenCalledWith({ params: { id: sync.id } });
    await expect(room.syncSteps).toHaveCount(0);

    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => api.startFotufilmSync.calls.length).toBe(2);
    const [first, again] = api.startFotufilmSync.calls;
    expect(again).toEqual(first);
    expect(api.startFotufilmSync).toHaveBeenCalledWith({
      body: expect.objectContaining({ sourceId: source.id, assetIds: [photos[3].id], parts: defaultSyncLeaves() }),
    });
    await expect(room.syncSteps).toHaveCount(1);
    await expect(room.status).toBeVisible();
  });

  test('a sync cancelled before any photo is synced leaves no entry, and the next dialog remembers the parts last ticked', async ({
    page,
    app,
    api,
    data,
  }) => {
    const room = await openEditor(page, app);
    await room.frame(photos[2]).click({ modifiers: ['ControlOrMeta'] });
    await page.keyboard.press('ControlOrMeta+Shift+s');
    await room.part('crop').check();
    await room.part('light').uncheck();
    await room.confirm.click();
    await expect.poll(() => api.startFotufilmSync.calls.length).toBe(1);
    const sync = data.getFotufilmSyncs()[0];
    const ticked = new Set(
      defaultSyncLeaves()
        .filter((leaf) => leaf !== 'light')
        .concat('crop'),
    );
    expect(api.startFotufilmSync).toHaveBeenCalledWith({
      body: expect.objectContaining({ parts: SYNC_LEAVES.filter((leaf) => ticked.has(leaf)) }),
    });

    await room.cancel.click();
    await expect.poll(() => api.cancelFotufilmSync.calls.length).toBe(1);
    expect(api.cancelFotufilmSync).toHaveBeenCalledWith({ params: { id: sync.id } });
    await expect(room.status).toBeHidden();
    await expect(room.toast).toBeHidden();
    await expect(room.syncSteps).toHaveCount(0);

    await page.keyboard.press('ControlOrMeta+Shift+s');
    await expect(room.dialog).toBeVisible();
    for (const leaf of SYNC_LEAVES) {
      await (ticked.has(leaf) ? expect(room.part(leaf)).toBeChecked() : expect(room.part(leaf)).not.toBeChecked());
    }
    await page.keyboard.press('Escape');
    await expect(room.dialog).toBeHidden();
    await expect(room.root).toBeVisible();
  });
});
