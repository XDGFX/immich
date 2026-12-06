import {
  automaticLens,
  newEdit,
  newMask,
  parseCrs,
  readSidecar,
  withLensChoice,
  writeSidecar,
  type Edit,
  type OriginalLens,
  type SyncLeaf,
} from '@immich/edit-model';
import { ConflictException } from '@nestjs/common';
import { Kysely } from 'kysely';
import { existsSync } from 'node:fs';
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { FotufilmSyncResponseDto, FotufilmSyncStatus, FotufilmSyncTargetState } from 'src/dtos/fotufilm-sync.dto.js';
import { AssetFileType, AssetType, JobName, QueueName } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import { FotufilmPresetRepository } from 'src/repositories/fotufilm-preset.repository.js';
import {
  FotufilmRenderRepository,
  RenderError,
  type OriginalInfo,
} from 'src/repositories/fotufilm-render.repository.js';
import { FotufilmSyncRepository } from 'src/repositories/fotufilm-sync.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { WebsocketRepository } from 'src/repositories/websocket.repository.js';
import { DB } from 'src/schema/index.js';
import { sidecarPathFor } from 'src/services/fotufilm-files.js';
import { renderCurrentEdit } from 'src/services/fotufilm-render-edit.js';
import { EDITED_SINCE_SYNC, FotufilmSyncService, SYNC_RETENTION_MS } from 'src/services/fotufilm-sync.service.js';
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

/** What immich-render says of an original with nothing of note: the size newOriginal makes, no lens data. */
const PLAIN_ORIGINAL: OriginalInfo = {
  width: 16,
  height: 12,
  orientation: 1,
  asShotWhite: null,
  cameraModel: null,
  cameraProfiles: [],
  lens: null,
};

/** immich-render's `lens` for an invented lens, with the profiles folder as given. */
const lensOf = (model: string, lens: Partial<OriginalLens> = {}): OriginalLens => ({
  make: 'Example',
  model,
  focalLength: 35,
  aperture: 4,
  distance: null,
  builtIn: { kind: null, chromaticAberration: false, vignetting: false },
  adobe: [],
  lensfun: [],
  ...lens,
});
const lensProfile = (name: string, digest: string) => ({
  name: `Adobe (${name})`,
  file: `${name}.lcp`,
  digest,
  maker: 'Example',
  model: name,
});
const WIDE = lensProfile('EXAMPLE 24mm F2.8', 'a'.repeat(32));
const LONG = lensProfile('EXAMPLE 85mm F1.8', 'b'.repeat(32));
/** The profiles folder holds both; `own` is the one for the lens asked about. */
const profilesFolder = (own: typeof WIDE) => [WIDE, LONG].map((item) => ({ ...item, matches: item === own }));

/** A Lightroom sidecar of a photograph turned a quarter turn clockwise in Lightroom, and cropped there. */
const turnedInLightroom = (rawFileName: string) => `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 7.0">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:tiff="http://ns.adobe.com/tiff/1.0/"
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   tiff:Orientation="6"
   crs:Version="15.0"
   crs:ProcessVersion="11.0"
   crs:WhiteBalance="As Shot"
   crs:HasCrop="True"
   crs:CropLeft="0.1"
   crs:CropTop="0.2"
   crs:CropRight="0.5"
   crs:CropBottom="0.6"
   crs:CropAngle="0"
   crs:HasSettings="True"
   crs:RawFileName="${rawFileName}"/>
 </rdf:RDF>
</x:xmpmeta>
`;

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
  render.original.mockResolvedValue(PLAIN_ORIGINAL);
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
      default: {
        // Any other job (Immich re-reading a sidecar) only has to complete.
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

/** The lens part of the last edit an original's sidecar holds. */
const lensOn = async (original: Original) => {
  const sidecar = await sidecarOf(original);
  return sidecar.kind === 'edits' ? sidecar.edits.at(-1)!.parts.lens : undefined;
};

const isEdited = async (ctx: Setup['ctx'], id: string) => {
  const asset = await ctx.database
    .selectFrom('asset')
    .select('isEdited')
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
  return asset.isEdited;
};

const targetsOf = (ctx: Setup['ctx'], syncId: string) => ctx.get(FotufilmSyncRepository).getTargets(syncId);

/** The sidecars Immich has on record for an original. */
const sidecarFilesOf = async (ctx: Setup['ctx'], id: string) => {
  const files = await ctx.database
    .selectFrom('asset_file')
    .select('path')
    .where('assetId', '=', id)
    .where('type', '=', AssetFileType.Sidecar)
    .execute();
  return files.map((file) => file.path);
};

/** A made-up Lightroom sidecar in Lightroom's layout, with one moved slider. */
const lightroomSidecar = (rawFileName: string) => `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 7.0">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:Version="15.0"
   crs:ProcessVersion="11.0"
   crs:WhiteBalance="As Shot"
   crs:Exposure2012="+0.50"
   crs:HasSettings="True"
   crs:AlreadyApplied="False"
   crs:RawFileName="${rawFileName}"/>
 </rdf:RDF>
</x:xmpmeta>
`;

/** A raw original that is never decoded here (immich-render is faked), with Lightroom's sidecar beside it. */
const newRawWithLightroom = async (ctx: Setup['ctx'], folder: string, ownerId: string, name: string) => {
  const originalPath = join(folder, name);
  await writeFile(originalPath, 'not read: immich-render is faked');
  const sidecarPath = sidecarPathFor(originalPath);
  await writeFile(sidecarPath, lightroomSidecar(name));
  const { asset } = await ctx.newAsset({ ownerId, originalPath, originalFileName: name, type: AssetType.Image });
  return { id: asset.id, originalPath, sidecarPath };
};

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
  // One at a time, in order: each is an insert on the one test database.
  const targets = await Array.fromAsync(names, (name) => newOriginal(ctx, folder, user.id, name));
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
      .map((call) => call[2] as FotufilmSyncResponseDto)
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

  it("chooses the lens again for each target's own lens, and carries only what was set by hand", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const { sut, ctx, render, runAll } = setup();
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG']);
    const [long, corrected] = shot.targets;
    const lenses = new Map([
      [shot.source.originalPath, lensOf(WIDE.model, { adobe: profilesFolder(WIDE) })],
      [long.originalPath, lensOf(LONG.model, { adobe: profilesFolder(LONG) })],
      [
        corrected.originalPath,
        lensOf('EXAMPLE 12-60mm', {
          builtIn: { kind: 'rw2-distortion', chromaticAberration: false, vignetting: false },
          adobe: profilesFolder(WIDE),
        }),
      ],
    ]);
    render.original.mockImplementation((path) => Promise.resolve({ ...PLAIN_ORIGINAL, lens: lenses.get(path)! }));
    // The source as the editor opened it: the profile for its own lens, and one scale moved by hand.
    const edit = editWith('source-edit', (source) => {
      source.parts.lens = {
        ...withLensChoice(source.parts.lens, automaticLens(lenses.get(shot.source.originalPath)!)),
        distortionScale: 60,
      };
    });
    expect(edit.parts.lens.profileFile).toBe(WIDE.file);

    await sut.start(shot.auth, { sourceId: shot.source.id, edit, assetIds: [long.id, corrected.id], parts: ['lens'] });
    await runAll();

    await expect(lensOn(long)).resolves.toMatchObject({ profileFile: LONG.file, builtIn: false, distortionScale: 60 });
    await expect(lensOn(corrected)).resolves.toMatchObject({ profileFile: null, builtIn: true, distortionScale: 60 });
  });

  it("puts masks at the same place in a target's own frame when Masks is ticked", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const { sut, ctx, runAll } = setup();
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG']);
    const [target] = shot.targets;
    // The target shows the right half of its photograph.
    const own = editWith('own-edit', (edit) => (edit.parts.crop.left = 0.5));
    await withEdits(target, [own], own.id);
    const edit = editWith('source-edit', (source) => {
      source.parts.masks = [
        {
          ...newMask({ id: 'sky', name: 'Sky' }),
          comps: [
            { id: 'c1', op: 'add', invert: false, kind: 'linear', a: { x: 0.25, y: 0.5 }, b: { x: 0.75, y: 0.5 } },
          ],
        },
      ];
    });

    await sut.start(shot.auth, { sourceId: shot.source.id, edit, assetIds: [target.id], parts: ['masks'] });
    await runAll();

    const after = await sidecarOf(target);
    const synced = after.kind === 'edits' ? after.edits.at(-1)! : undefined;
    expect(synced?.parts.crop).toEqual(own.parts.crop);
    expect(synced?.parts.masks[0].comps[0]).toMatchObject({ a: { x: 0.625, y: 0.5 }, b: { x: 0.875, y: 0.5 } });
  });

  it('fails a target rather than sync a lens or masks without knowing the photographs', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const { sut, ctx, render, runAll } = setup();
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG']);
    const [target] = shot.targets;
    render.original.mockRejectedValue(new RenderError('unreachable', 'immich-render is not answering'));

    const started = await sut.start(shot.auth, {
      sourceId: shot.source.id,
      edit: sourceEdit(),
      assetIds: [target.id],
      parts: ['light', 'lens'],
    });
    await runAll();

    expect(await targetsOf(ctx, started.id)).toMatchObject([{ state: FotufilmSyncTargetState.Failed }]);
    expect(existsSync(target.sidecarPath)).toBe(false);
  });

  it('imports a photograph turned in Lightroom by the orientation immich-render applied, not the one Immich stores', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { ctx, render, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG']);
    const [target] = shot.targets;
    // The file's own orientation is 1, and immich-render decodes by it. Lightroom's sidecar says 6,
    // which Immich's metadata takes over the file's.
    await writeFile(join(folder.path, 'FRAME_0001.xmp'), turnedInLightroom('FRAME_0001.JPG'));
    await ctx.newExif({ assetId: target.id, orientation: '6' });
    render.original.mockResolvedValue({ ...PLAIN_ORIGINAL, orientation: 1 });

    await start(setupResult, shot, [target.id], ['light']);
    await runAll();

    const after = await sidecarOf(target);
    // The turn is the edit's own, and the corners are of the photograph as Lightroom shows it:
    // (x, y) on the sensor is at (1 − y, x) after a quarter turn clockwise.
    expect(after.kind === 'edits' && after.edits[0].parts.crop).toEqual({
      quarterTurns: 1,
      mirror: false,
      angle: 0,
      left: 0.8,
      top: 0.1,
      right: 0.4,
      bottom: 0.5,
    });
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
    const syncedTargets = await targetsOf(ctx, started.id);
    const editedSinceTarget = syncedTargets[2];

    const undoing = await sut.undo(shot.auth, started.id);
    expect(undoing.status).toBe(FotufilmSyncStatus.Undoing);
    await runAll();

    await expect(sidecarOf(hadEdits)).resolves.toEqual(before);
    // It had no sidecar, and has none again: the one the sync made is gone, and Immich has forgotten it.
    expect(existsSync(hadNone.sidecarPath)).toBe(false);
    await expect(sidecarFilesOf(ctx, hadNone.id)).resolves.toEqual([]);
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
    const stateBefore = await before.ctx.get(FotufilmEditRepository).getState(first.id);
    const savedAt = stateBefore?.lastSavedAt;
    const sidecar = await readFile(first.sidecarPath);

    const after = setup();
    await after.sut.resume();
    await after.runAll();

    const [firstTarget, secondTarget] = await targetsOf(after.ctx, started.id);
    expect(firstTarget).toEqual({ ...savedTarget, state: FotufilmSyncTargetState.Done });
    expect(firstTarget.before).toEqual({ edits: [own], currentId: own.id });
    await expect(readFile(first.sidecarPath)).resolves.toEqual(sidecar);
    await expect(after.ctx.get(FotufilmEditRepository).getState(first.id)).resolves.toMatchObject({
      lastSavedAt: savedAt,
    });
    expect(secondTarget.state).toBe(FotufilmSyncTargetState.Done);
    await expect(after.sut.get(shot.auth, started.id)).resolves.toMatchObject({
      status: FotufilmSyncStatus.Finished,
      done: 2,
    });
  });

  it('leaves a sidecar it created where it is on undo, once something else has written to it', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { sut, ctx, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG']);
    const [target] = shot.targets;
    const started = await start(setupResult, shot, [target.id]);
    await runAll();
    // As Immich or another program would: something of its own, written into the file since.
    const touched = `${await readFile(target.sidecarPath, 'utf8')}<!-- written since -->\n`;
    await writeFile(target.sidecarPath, touched);

    await sut.undo(shot.auth, started.id);
    await runAll();

    await expect(sidecarOf(target)).resolves.toEqual({ kind: 'none' });
    await expect(readFile(target.sidecarPath, 'utf8')).resolves.toContain('<!-- written since -->');
    await expect(sidecarFilesOf(ctx, target.id)).resolves.toEqual([target.sidecarPath]);
  });

  it("starts from a Lightroom edit, and undo leaves Lightroom's own sidecars as they were", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { sut, ctx, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG']);
    const [jpeg] = shot.targets;
    // A JPEG whose Lightroom edit is in a stem-named sidecar, and a raw whose sidecar is Lightroom's own.
    const stem = join(folder.path, 'FRAME_0001.xmp');
    await writeFile(stem, lightroomSidecar('FRAME_0001.JPG'));
    const raw = await newRawWithLightroom(ctx, folder.path, shot.user.id, 'FRAME_0002.NEF');
    const lightroom = lightroomSidecar('FRAME_0002.NEF');

    const started = await start(setupResult, shot, [jpeg.id, raw.id], ['film.stock']);
    await runAll();

    // Each keeps Lightroom's exposure under the source's film: the base was the Lightroom edit.
    for (const target of [jpeg, raw]) {
      const synced = await sidecarOf(target);
      expect(synced.kind === 'edits' && synced.edits[0].parts).toMatchObject({
        light: { exposure: 0.5 },
        film: { stock: sourceEdit().parts.film.stock },
      });
    }
    await expect(readFile(stem, 'utf8')).resolves.toBe(lightroomSidecar('FRAME_0001.JPG'));
    expect(parseCrs(await readFile(raw.sidecarPath, 'utf8'))).toEqual(parseCrs(lightroom));

    await sut.undo(shot.auth, started.id);
    await runAll();

    // The JPEG's own sidecar was the sync's, and is gone, so Lightroom's is the one Immich reads again.
    expect(existsSync(jpeg.sidecarPath)).toBe(false);
    await expect(readFile(stem, 'utf8')).resolves.toBe(lightroomSidecar('FRAME_0001.JPG'));
    // The raw's sidecar was Lightroom's before the sync: it stays, with nothing of ours and all of Lightroom's.
    const restored = await readFile(raw.sidecarPath, 'utf8');
    expect(readSidecar(restored)).toEqual({ kind: 'none' });
    expect(parseCrs(restored)).toEqual(parseCrs(lightroom));
  });

  it('undoes what a cancelled sync had saved, and leaves the skipped targets untouched', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { sut, ctx, runNext, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG']);
    const [saved, skipped] = shot.targets;
    const started = await start(setupResult, shot, [saved.id, skipped.id]);
    await runNext();
    await sut.cancel(shot.auth, started.id);
    await runAll();
    expect(existsSync(saved.sidecarPath)).toBe(true);

    await sut.undo(shot.auth, started.id);
    await runAll();

    expect(existsSync(saved.sidecarPath)).toBe(false);
    expect(existsSync(skipped.sidecarPath)).toBe(false);
    const sync = await sut.get(shot.auth, started.id);
    expect([sync.status, ...sync.targets.map((target) => target.state)]).toEqual(['undone', 'undone', 'skipped']);
  });

  it('undoes a target that was being saved when undo was asked for', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { sut, ctx, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG']);
    const [midSave, queued] = shot.targets;
    const started = await start(setupResult, shot, [midSave.id, queued.id]);
    // Undo arrives as the first target's save queues its render: after its write, before the step ends.
    const jobs = ctx.getMock(JobRepository).queue;
    const enqueue = jobs.getMockImplementation()!;
    let asked = false;
    jobs.mockImplementation(async (item) => {
      if (item.name === JobName.AssetEditThumbnailGeneration && !asked) {
        asked = true;
        await sut.undo(shot.auth, started.id);
      }
      return enqueue(item);
    });

    await runAll();

    expect(asked).toBe(true);
    expect(existsSync(midSave.sidecarPath)).toBe(false);
    expect(existsSync(queued.sidecarPath)).toBe(false);
    const sync = await sut.get(shot.auth, started.id);
    expect([sync.status, ...sync.targets.map((target) => target.state)]).toEqual(['undone', 'undone', 'skipped']);
  });

  it('finishes an undo that a restart interrupted', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const before = setup();
    const shot = await shoot(before.ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG']);
    const [first, second] = shot.targets;
    const own = editWith('own-edit', (edit) => (edit.parts.light.exposure = -0.5));
    await withEdits(first, [own], own.id);
    const asItWas = await sidecarOf(first);
    const started = await start(before, shot, [first.id, second.id]);
    await before.runAll();
    // Undo is asked for, and the server stops before its job runs.
    await before.sut.undo(shot.auth, started.id);

    const after = setup();
    await after.sut.resume();
    await after.runAll();

    await expect(sidecarOf(first)).resolves.toEqual(asItWas);
    expect(existsSync(second.sidecarPath)).toBe(false);
    await expect(after.sut.get(shot.auth, started.id)).resolves.toMatchObject({ status: FotufilmSyncStatus.Undone });
  });

  it('snapshots a target as it is when the sync writes to it, not as it was when a restart interrupted', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const before = setup();
    const shot = await shoot(before.ctx, folder.path, ['FRAME_0001.JPG']);
    const [target] = shot.targets;
    const own = editWith('own-edit', (edit) => (edit.parts.light.exposure = -0.5));
    await withEdits(target, [own], own.id);
    const started = await start(before, shot, [target.id]);
    // The target is claimed and a snapshot taken, and the server stops before the save.
    const syncs = before.ctx.get(FotufilmSyncRepository);
    await syncs.claimNext(started.id);
    await syncs.setSnapshot(started.id, target.id, { edits: [own], currentId: own.id });
    // Meanwhile Cal saves an edit of his own.
    const cal = editWith('cal-meanwhile', (edit) => (edit.parts.light.exposure = -1));
    await editorService().saveEdit(shot.auth, target.id, { edit: cal });

    const after = setup();
    await after.sut.resume();
    await after.runAll();
    const [synced] = await targetsOf(after.ctx, started.id);
    expect(synced.state).toBe(FotufilmSyncTargetState.Done);
    // The sync merged over the edit Cal saved, which is the one current before it.
    expect(synced.before).toMatchObject({ currentId: cal.id });

    await after.sut.undo(shot.auth, started.id);
    await after.runAll();

    const restored = await sidecarOf(target);
    expect(restored).toMatchObject({ kind: 'edits', currentId: cal.id });
    expect(restored.kind === 'edits' && restored.edits.map((edit) => edit.id)).toEqual([own.id, cal.id]);
  });

  it("waits for another process's write of the same sidecar, and for no other original's", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const { ctx } = setup();
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG']);
    const [held, free] = shot.targets;
    // Another process is part-way through its read-modify-write of the first original's sidecar.
    const holder = Promise.withResolvers<void>();
    const holding = Promise.withResolvers<void>();
    const other = ctx.get(FotufilmEditRepository).withSidecarLock(held.id, async () => {
      holding.resolve();
      await holder.promise;
    });
    await holding.promise;
    const editor = editorService();

    const waiting = editor.saveEdit(shot.auth, held.id, { edit: sourceEdit() });
    await editor.saveEdit(shot.auth, free.id, { edit: sourceEdit() });

    expect(existsSync(free.sidecarPath)).toBe(true);
    expect(existsSync(held.sidecarPath)).toBe(false);

    holder.resolve();
    await other;
    await waiting;
    await expect(sidecarOf(held)).resolves.toMatchObject({ kind: 'edits', currentId: sourceEdit().id });
  });

  it('refuses a sync over a photo another of the same owner is still working on', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { ctx, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG', 'FRAME_0003.JPG']);
    const [first, shared, third] = shot.targets;
    await start(setupResult, shot, [first.id, shared.id]);

    await expect(start(setupResult, shot, [shared.id, third.id])).rejects.toBeInstanceOf(ConflictException);
    // Photos the first sync does not touch are free.
    await expect(start(setupResult, shot, [third.id])).resolves.toMatchObject({ total: 1 });

    await runAll();
    await expect(start(setupResult, shot, [shared.id])).resolves.toMatchObject({ total: 1 });
  });

  it('undoes one sync after another in either order: each puts back what was current before it', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { sut, ctx, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG']);
    const [target] = shot.targets;
    const earlier = await start(setupResult, shot, [target.id], ['light']);
    await runAll();
    const later = await start(setupResult, shot, [target.id], ['film.stock']);
    await runAll();
    const [{ editId: earlierEdit }] = await targetsOf(ctx, earlier.id);
    const [{ editId: laterEdit }] = await targetsOf(ctx, later.id);

    // The earlier sync's edit is no longer current: undoing it leaves the photo alone, and says why.
    await sut.undo(shot.auth, earlier.id);
    await runAll();
    await expect(sidecarOf(target)).resolves.toMatchObject({ currentId: laterEdit });
    await expect(targetsOf(ctx, earlier.id)).resolves.toMatchObject([{ error: EDITED_SINCE_SYNC }]);

    // Undoing the later one puts back what was current before it, which is the earlier sync's edit.
    await sut.undo(shot.auth, later.id);
    await runAll();
    await expect(sidecarOf(target)).resolves.toMatchObject({ currentId: earlierEdit });
  });

  it("counts the targets whose only edit is Lightroom's, which a sync would save as an edit of ours", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const { sut, ctx } = setup();
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG', 'FRAME_0003.JPG']);
    const [plain, lightroomOnly, ours] = shot.targets;
    await writeFile(join(folder.path, 'FRAME_0002.xmp'), lightroomSidecar('FRAME_0002.JPG'));
    // This one has a Lightroom edit too, and an edit of ours that is current: the sync starts from ours.
    await writeFile(join(folder.path, 'FRAME_0003.xmp'), lightroomSidecar('FRAME_0003.JPG'));
    const own = editWith('own-edit', (edit) => (edit.parts.light.exposure = -0.5));
    await withEdits(ours, [own], own.id);
    // Another user's photo with a Lightroom edit: a sync would skip it.
    const { user: stranger } = await ctx.newUser();
    const theirs = await newRawWithLightroom(ctx, folder.path, stranger.id, 'FRAME_0009.NEF');

    await expect(
      sut.preview(shot.auth, { assetIds: [plain.id, lightroomOnly.id, ours.id, theirs.id] }),
    ).resolves.toEqual({ lightroomOnly: 1 });
  });

  it('forgets a sync that ended longer ago than it is kept, and none that is unfinished or recent', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { sut, ctx, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG', 'FRAME_0003.JPG']);
    const [first, second, third] = shot.targets;
    const syncs = ctx.get(FotufilmSyncRepository);
    const old = await start(setupResult, shot, [first.id]);
    const recent = await start(setupResult, shot, [second.id]);
    await runAll();
    // Started as long ago as the old one, and never finished: a restart would still pick it up.
    const unfinished = await start(setupResult, shot, [third.id]);
    const longAgo = new Date(Date.now() - SYNC_RETENTION_MS - 60_000);
    await syncs.update(old.id, { endedAt: longAgo, createdAt: longAgo });
    await syncs.update(unfinished.id, { createdAt: longAgo });

    await sut.onBootstrap();

    await expect(syncs.get(old.id)).resolves.toBeUndefined();
    await expect(targetsOf(ctx, old.id)).resolves.toEqual([]);
    await expect(syncs.get(recent.id)).resolves.toMatchObject({ status: FotufilmSyncStatus.Finished });
    await expect(syncs.get(unfinished.id)).resolves.toMatchObject({ status: FotufilmSyncStatus.Running });
  });

  it('marks a target it cannot write as failed without touching its sidecar, and carries on', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-sync-'));
    const setupResult = setup();
    const { sut, ctx, runAll } = setupResult;
    const shot = await shoot(ctx, folder.path, ['FRAME_0001.JPG', 'FRAME_0002.JPG']);
    const [broken, sound] = shot.targets;
    const notXml = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF>';
    await writeFile(broken.sidecarPath, notXml);

    const started = await start(setupResult, shot, [broken.id, sound.id]);
    await runAll();

    const [failed, done] = await targetsOf(ctx, started.id);
    expect(failed).toMatchObject({
      state: FotufilmSyncTargetState.Failed,
      error: expect.stringContaining('well-formed'),
    });
    await expect(readFile(broken.sidecarPath, 'utf8')).resolves.toBe(notXml);
    expect(done.state).toBe(FotufilmSyncTargetState.Done);
    await expect(sut.get(shot.auth, started.id)).resolves.toMatchObject({ status: FotufilmSyncStatus.Finished });
  });
});
