import { newEdit, readSidecar, writeSidecar, type Edit, type SyncLeaf } from '@immich/edit-model';
import { Kysely } from 'kysely';
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { FotufilmSyncResponseDto, FotufilmSyncStatus, FotufilmSyncTargetState } from 'src/dtos/fotufilm-sync.dto.js';
import { AssetType, JobName, QueueName } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import { FotufilmPresetRepository } from 'src/repositories/fotufilm-preset.repository.js';
import { FotufilmRenderRepository } from 'src/repositories/fotufilm-render.repository.js';
import { FotufilmSyncRepository } from 'src/repositories/fotufilm-sync.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { WebsocketRepository } from 'src/repositories/websocket.repository.js';
import { DB } from 'src/schema/index.js';
import { sidecarPathFor } from 'src/services/fotufilm-files.js';
import { renderCurrentEdit } from 'src/services/fotufilm-render-edit.js';
import { EDITED_SINCE_SYNC, FotufilmSyncService } from 'src/services/fotufilm-sync.service.js';
import { FotufilmService } from 'src/services/fotufilm.service.js';
import type { JobItem } from 'src/types.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

// Immich fork: the sync job, on real sidecars in a temporary folder, with immich-render faked behind the
// render seam and the job queue run here as Immich's job service runs it: the handler, then JobComplete.

let defaultDatabase: Kysely<DB>;

const options = (database: Kysely<DB>) => ({
  database,
  real: [
    AccessRepository,
    AssetRepository,
    FotufilmEditRepository,
    FotufilmPresetRepository,
    FotufilmSyncRepository,
    MetadataRepository,
    StorageRepository,
  ],
  mock: [EventRepository, FotufilmRenderRepository, JobRepository, LoggingRepository, WebsocketRepository],
});

const exiftools: MetadataRepository[] = [];

/** A sync service with its own queue and websocket, as a fresh server process would have. */
const setup = () => {
  const { sut, ctx } = newMediumService(FotufilmSyncService, options(defaultDatabase));
  exiftools.push(ctx.get(MetadataRepository));
  const queue: JobItem[] = [];
  ctx.getMock(JobRepository).queue.mockImplementation((item) => {
    queue.push(item);
    return Promise.resolve();
  });
  ctx.getMock(JobRepository).queueAll.mockImplementation((items) => {
    queue.push(...items);
    return Promise.resolve();
  });
  const render = ctx.getMock(FotufilmRenderRepository);
  render.render.mockResolvedValue({ image: Buffer.from('a render'), profileFallback: null });
  render.original.mockResolvedValue({ asShotWhite: null, cameraProfiles: [], cameraModel: null } as never);
  const websocket = ctx.getMock(WebsocketRepository);
  websocket.clientSend.mockImplementation(() => {});

  /** Runs the next queued job, then tells the service it completed. The edited-thumbnail job only renders. */
  const runNext = async () => {
    const job = queue.shift();
    if (!job) {
      return false;
    }
    switch (job.name) {
      case JobName.FotufilmSyncStep: {
        await sut.handleStep(job.data);
        break;
      }
      case JobName.FotufilmSyncUndo: {
        await sut.handleUndo(job.data);
        break;
      }
      case JobName.AssetEditThumbnailGeneration: {
        const asset = await ctx.get(AssetRepository).getById(job.data.id);
        await renderCurrentEdit({ edits: ctx.get(FotufilmEditRepository), render }, asset!);
        break;
      }
    }
    await sut.onJobComplete(QueueName.Editor, job);
    return true;
  };
  const runAll = async () => {
    while (await runNext()) {
      // until the queue is empty
    }
  };
  return { sut, ctx, render, websocket, runNext, runAll };
};

type Setup = ReturnType<typeof setup>;

/** The editor's own service, on the same database, for saves made outside the sync. */
const editorService = () => {
  const { sut, ctx } = newMediumService(FotufilmService, options(defaultDatabase));
  exiftools.push(ctx.get(MetadataRepository));
  ctx.getMock(JobRepository).queue.mockResolvedValue();
  return sut;
};

const editWith = (id: string, change: (edit: Edit) => void): Edit => {
  const edit = newEdit({ id, name: '6 Dec 2026' });
  change(edit);
  return edit;
};

/** A synthetic JPEG with no metadata, so no Lightroom edit. */
const newOriginal = async (ctx: Setup['ctx'], folder: string, ownerId: string, name: string) => {
  const originalPath = join(folder, name);
  await sharp({ create: { width: 16, height: 12, channels: 3, background: { r: 90, g: 120, b: 150 } } })
    .jpeg()
    .toFile(originalPath);
  const { asset } = await ctx.newAsset({ ownerId, originalPath, originalFileName: name, type: AssetType.Image });
  return { id: asset.id, originalPath, sidecarPath: sidecarPathFor(originalPath) };
};

type Original = Awaited<ReturnType<typeof newOriginal>>;

const withEdits = async (original: Original, edits: Edit[], currentId: string) =>
  writeFile(original.sidecarPath, writeSidecar(undefined, { edits, currentId }));

const sidecarOf = async (original: Original) => readSidecar(await readFile(original.sidecarPath, 'utf8'));

const isEdited = async (ctx: Setup['ctx'], id: string) =>
  (await ctx.database.selectFrom('asset').select('isEdited').where('id', '=', id).executeTakeFirstOrThrow()).isEdited;

const targetsOf = (ctx: Setup['ctx'], syncId: string) => ctx.get(FotufilmSyncRepository).getTargets(syncId);

/** The source's edit: Portra-like film and +1 exposure, everything else at defaults. */
const sourceEdit = () =>
  editWith('source-edit', (edit) => {
    edit.parts.light.exposure = 1;
    edit.parts.film.enabled = true;
    edit.parts.film.stock = 'portra400';
  });

/** A user with a source original and the given targets, in a temporary folder. */
const shoot = async (ctx: Setup['ctx'], folder: string, names: string[]) => {
  const { user } = await ctx.newUser();
  const source = await newOriginal(ctx, folder, user.id, 'FRAME_0000.JPG');
  const targets = [];
  for (const name of names) {
    targets.push(await newOriginal(ctx, folder, user.id, name));
  }
  return { auth: factory.auth({ user }), user, source, targets };
};

const start = (
  { sut }: Setup,
  { auth, source }: Awaited<ReturnType<typeof shoot>>,
  assetIds: string[],
  parts: SyncLeaf[] = ['light'],
) => sut.start(auth, { sourceId: source.id, edit: sourceEdit(), assetIds, parts });

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

afterEach(async () => {
  for (const exiftool of exiftools.splice(0)) {
    await exiftool.teardown();
  }
});

describe(FotufilmSyncService.name, () => {
  it('syncs each target in turn, queued then rendering then done, telling only the owner, with no editor open', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { ctx, websocket, render, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG']);
    const [first, second] = shot.targets;

    const started = await start(setupResult, shot, [first.id, second.id]);
    expect(started).toMatchObject({ status: FotufilmSyncStatus.Running, total: 2, done: 0 });

    await runAll();

    const sent = websocket.clientSend.mock.calls;
    expect(sent.every(([event, room]) => event === 'on_fotufilm_sync' && room === shot.user.id)).toBe(true);
    const progress = sent
      .map(([, , dto]) => dto as FotufilmSyncResponseDto)
      .map((dto) => [dto.status, dto.done, ...dto.targets.map((target) => target.state)]);
    expect(progress).toEqual([
      ['running', 0, 'queued', 'queued'],
      ['running', 1, 'rendering', 'queued'],
      ['running', 1, 'done', 'queued'],
      ['running', 2, 'done', 'rendering'],
      ['running', 2, 'done', 'done'],
      ['finished', 2, 'done', 'done'],
    ]);
    // Rendered one at a time through the seam, each the target's new current edit.
    const targets = await targetsOf(ctx, started.id);
    expect(render.render.mock.calls.map(([{ edit }]) => edit.id)).toEqual(targets.map((target) => target.editId));
    // Saved as an editor save is, so the rendered copy follows by the settle rule without an editor.
    for (const { id } of shot.targets) {
      const state = await ctx.get(FotufilmEditRepository).getState(id);
      expect(state?.lastSavedAt).toBeInstanceOf(Date);
      expect(await isEdited(ctx, id)).toBe(true);
    }
  });

  it("replaces the ticked parts and keeps the target's others, on a target with an edit and one with none", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { ctx, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG']);
    const [edited, unedited] = shot.targets;
    const own = editWith('own-edit', (edit) => {
      edit.parts.light.exposure = -0.5;
      edit.parts.colour.vibrance = 20;
    });
    await withEdits(edited, [own], own.id);

    const started = await start(setupResult, shot, [edited.id, unedited.id], ['light']);
    await runAll();

    const [editedTarget, uneditedTarget] = await targetsOf(ctx, started.id);
    const source = sourceEdit();
    const afterEdited = await sidecarOf(edited);
    expect(afterEdited).toMatchObject({ kind: 'edits', currentId: editedTarget.editId });
    const synced = afterEdited.kind === 'edits' ? afterEdited.edits : [];
    expect(synced.map((edit) => edit.id)).toEqual([own.id, editedTarget.editId]);
    expect(synced[0]).toEqual(own);
    expect(synced[1].parts).toEqual({ ...own.parts, light: source.parts.light });

    const afterUnedited = await sidecarOf(unedited);
    const fresh = newEdit({ id: 'fresh', name: '' });
    expect(afterUnedited).toMatchObject({ kind: 'edits', currentId: uneditedTarget.editId });
    expect(afterUnedited.kind === 'edits' && afterUnedited.edits[0].parts).toEqual({
      ...fresh.parts,
      light: source.parts.light,
    });
  });

  it("starts a target with no edit from its owner's default preset", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { ctx, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG']);
    const [target] = shot.targets;
    const grade = { ...newEdit({ id: 'preset', name: '' }).parts.grade, shadowsWarmth: 30 };
    await ctx.database
      .insertInto('fotufilm_preset')
      .values({ ownerId: shot.user.id, name: 'Warm shadows', description: '', isDefault: true, parts: { grade } })
      .execute();

    await start(setupResult, shot, [target.id], ['light']);
    await runAll();

    const after = await sidecarOf(target);
    expect(after.kind === 'edits' && after.edits[0].parts.grade).toEqual(grade);
  });

  it("skips another user's original and never touches its sidecar", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { ctx, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG']);
    const { user: someoneElse } = await ctx.newUser();
    const theirs = await newOriginal(ctx, folder.path, someoneElse.id, 'FRAME_0002.JPG');
    const their = editWith('their-edit', (edit) => (edit.parts.light.exposure = 2));
    await withEdits(theirs, [their], their.id);
    const bytes = await readFile(theirs.sidecarPath);

    const started = await start(setupResult, shot, [shot.targets[0].id, theirs.id]);
    expect(started.targets).toEqual([
      { assetId: shot.targets[0].id, state: FotufilmSyncTargetState.Queued },
      { assetId: theirs.id, state: FotufilmSyncTargetState.Skipped },
    ]);
    await runAll();

    await expect(readFile(theirs.sidecarPath)).resolves.toEqual(bytes);
    await expect(setupResult.sut.get(factory.auth({ user: someoneElse }), started.id)).rejects.toThrow(
      'Sync not found',
    );
  });

  it('keeps the sync on the originals already synced when cancelled, and skips the rest', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { sut, ctx, runNext, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG', 'FRAME_0003.JPG']);
    const [first, second, third] = shot.targets;
    const started = await start(setupResult, shot, [first.id, second.id, third.id]);
    await runNext(); // the first target is saved, its render queued

    const cancelled = await sut.cancel(shot.auth, started.id);
    expect(cancelled.status).toBe(FotufilmSyncStatus.Cancelled);
    expect(cancelled.targets.map((target) => target.state)).toEqual(['rendering', 'skipped', 'skipped']);
    await runAll();

    const sync = await ctx.get(FotufilmSyncRepository).get(started.id);
    expect(sync).toMatchObject({ status: FotufilmSyncStatus.Cancelled, endedAt: expect.any(Date) });
    const [firstTarget] = await targetsOf(ctx, started.id);
    expect(firstTarget.state).toBe(FotufilmSyncTargetState.Done);
    await expect(sidecarOf(first)).resolves.toMatchObject({ currentId: firstTarget.editId });
    for (const untouched of [second, third]) {
      await expect(readFile(untouched.sidecarPath)).rejects.toThrow('ENOENT');
    }
  });

  it('undoes every target in one step, and leaves alone one edited since', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { sut, ctx, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG', 'FRAME_0003.JPG']);
    const [hadEdits, hadNone, editedSince] = shot.targets;
    const older = editWith('older', (edit) => (edit.parts.light.exposure = 0.3));
    const chosen = editWith('chosen', (edit) => (edit.parts.colour.vibrance = -10));
    await withEdits(hadEdits, [older, chosen], chosen.id);
    const before = await sidecarOf(hadEdits);
    const started = await start(setupResult, shot, [hadEdits.id, hadNone.id, editedSince.id]);
    await runAll();
    const cal = editWith('cal-after-sync', (edit) => (edit.parts.light.exposure = -1));
    await editorService().saveEdit(shot.auth, editedSince.id, { edit: cal });
    const [, , editedSinceTarget] = await targetsOf(ctx, started.id);

    const undoing = await sut.undo(shot.auth, started.id);
    expect(undoing.status).toBe(FotufilmSyncStatus.Undoing);
    await runAll();

    await expect(sidecarOf(hadEdits)).resolves.toEqual(before);
    await expect(sidecarOf(hadNone)).resolves.toEqual({ kind: 'none' });
    expect(await ctx.get(FotufilmEditRepository).getEdits(hadNone.id)).toEqual({ edits: [], currentId: null });
    expect(await isEdited(ctx, hadNone.id)).toBe(false);
    const after = await sidecarOf(editedSince);
    expect(after).toMatchObject({ kind: 'edits', currentId: cal.id });
    expect(after.kind === 'edits' && after.edits.map((edit) => edit.id)).toEqual([editedSinceTarget.editId, cal.id]);

    const sync = await sut.get(shot.auth, started.id);
    expect(sync.status).toBe(FotufilmSyncStatus.Undone);
    expect(sync.targets.map((target) => target.state)).toEqual(['undone', 'undone', 'done']);
    const targets = await targetsOf(ctx, started.id);
    expect(targets[2].error).toBe(EDITED_SINCE_SYNC);
  });

  it('carries on after a restart without saving or snapshotting a target twice', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const before = setup();
    const shot = await shoot(before.ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG']);
    const [first, second] = shot.targets;
    const own = editWith('own-edit', (edit) => (edit.parts.light.exposure = -0.5));
    await withEdits(first, [own], own.id);
    const started = await start(before, shot, [first.id, second.id]);
    await before.runNext(); // the first target is saved; then the server stops with its render still queued
    const [savedTarget] = await targetsOf(before.ctx, started.id);
    const savedAt = (await before.ctx.get(FotufilmEditRepository).getState(first.id))?.lastSavedAt;
    const sidecar = await readFile(first.sidecarPath);

    const after = setup();
    await after.sut.resume();
    await after.runAll();

    const [firstTarget, secondTarget] = await targetsOf(after.ctx, started.id);
    expect(firstTarget).toEqual({ ...savedTarget, state: FotufilmSyncTargetState.Done });
    expect(firstTarget.before).toEqual({ edits: [own], currentId: own.id });
    await expect(readFile(first.sidecarPath)).resolves.toEqual(sidecar);
    expect((await after.ctx.get(FotufilmEditRepository).getState(first.id))?.lastSavedAt).toEqual(savedAt);
    expect(secondTarget.state).toBe(FotufilmSyncTargetState.Done);
    await expect(after.sut.get(shot.auth, started.id)).resolves.toMatchObject({
      status: FotufilmSyncStatus.Finished,
      done: 2,
    });
  });
});
