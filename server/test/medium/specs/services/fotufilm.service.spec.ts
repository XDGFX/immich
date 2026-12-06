import { newEdit, readSidecar, type Edit } from '@immich/edit-model';
import { Kysely } from 'kysely';
import { mkdtempDisposable, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FotufilmErrorCode } from 'src/dtos/fotufilm.dto.js';
import { AssetType, JobName } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetEditRepository } from 'src/repositories/asset-edit.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import { FotufilmRenderRepository } from 'src/repositories/fotufilm-render.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { DB } from 'src/schema/index.js';
import { FotufilmService, FotufilmSidecarUnreadableException } from 'src/services/fotufilm.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const medium = newMediumService(FotufilmService, {
    database: defaultDatabase,
    real: [
      AccessRepository,
      AssetRepository,
      AssetEditRepository,
      FotufilmEditRepository,
      MetadataRepository,
      StorageRepository,
    ],
    mock: [EventRepository, FotufilmRenderRepository, JobRepository, LoggingRepository],
  });
  medium.ctx.getMock(JobRepository).queue.mockResolvedValue();
  return medium;
};

const sessionEdit = (id: string, exposure: number): Edit => {
  const edit = newEdit({ id, name: '5 Dec 2026' });
  edit.parts.film.stock = 'kodak-portra-400';
  edit.parts.light.exposure = exposure;
  return edit;
};

const renderJobs = (job: { queue: { mock: { calls: unknown[][] } } }) =>
  job.queue.mock.calls.filter(([item]) => (item as { name: JobName }).name === JobName.AssetEditThumbnailGeneration);

const newOriginal = async (ctx: ReturnType<typeof setup>['ctx'], folder: string, name: string) => {
  const { user } = await ctx.newUser();
  const originalPath = join(folder, name);
  await writeFile(originalPath, 'not read by these tests');
  const { asset } = await ctx.newAsset({
    ownerId: user.id,
    originalPath,
    originalFileName: name,
    type: AssetType.Image,
  });
  return { auth: factory.auth({ user }), asset };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(FotufilmService.name, () => {
  describe('saveEdit', () => {
    it('writes ff: to NAME.xmp beside a raw, caches it, sets the edited flag, leaves asset_edit empty and queues one render', async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-'));
      const { sut, ctx } = setup();
      const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000001.RW2');
      const edit = sessionEdit('edit-1', 0.5);

      await sut.saveEdit(auth, asset.id, { edit });

      expect(readSidecar(await readFile(join(folder.path, 'P1000001.xmp'), 'utf8'))).toEqual({
        kind: 'edits',
        edits: [edit],
        currentId: edit.id,
      });
      await expect(sut.getEdits(auth, asset.id)).resolves.toMatchObject({
        edits: [edit],
        currentId: edit.id,
        unreadableReason: null,
        renderFailure: null,
      });
      await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({ isEdited: true });
      await expect(ctx.get(AssetEditRepository).getAll(asset.id)).resolves.toEqual([]);
      expect(renderJobs(ctx.getMock(JobRepository))).toEqual([
        [{ name: JobName.AssetEditThumbnailGeneration, data: { id: asset.id } }],
      ]);
      expect(ctx.getMock(JobRepository).queue).toHaveBeenCalledWith({
        name: JobName.SidecarCheck,
        data: { id: asset.id },
      });
    });

    it("writes NAME.ext.xmp beside a JPEG, with the rating and keywords of its raw's NAME.xmp", async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-'));
      const { sut, ctx } = setup();
      const { auth, asset } = await newOriginal(ctx, folder.path, 'DSC_0001.JPG');
      await ctx.get(MetadataRepository).writeTags(join(folder.path, 'DSC_0001.xmp'), {
        Rating: 4,
        Subject: ['beach', 'dusk'],
      });

      await sut.saveEdit(auth, asset.id, { edit: sessionEdit('edit-1', 0.5) });

      const tags = await ctx.get(MetadataRepository).readTags(join(folder.path, 'DSC_0001.JPG.xmp'));
      expect(tags).toMatchObject({ Rating: 4, Subject: ['beach', 'dusk'] });
    });

    it('reads an edit cached by a build with fewer parts with each missing part and field at its default', async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-'));
      const { sut, ctx } = setup();
      const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000009.RW2');
      const saved = sessionEdit('session-1', 0.5);
      await sut.saveEdit(auth, asset.id, { edit: saved });
      // The row as a build before the Lens, Detail and Effects panels and masks wrote it.
      const { lens: _lens, detail: _detail, effects: _effects, masks: _masks, ...olderParts } = saved.parts;
      const { texture: _texture, curveRgb: _curveRgb, ...olderLight } = olderParts.light;
      const older = { ...saved, parts: { ...olderParts, light: olderLight } } as unknown as Edit;
      await ctx.database.updateTable('fotufilm_edit').set({ edit: older }).where('assetId', '=', asset.id).execute();

      const response = await sut.getEdits(auth, asset.id);

      expect(response.edits).toEqual([saved]);
      await expect(ctx.get(FotufilmEditRepository).getCurrent(asset.id)).resolves.toEqual(saved);
    });

    it('replaces the edit on a save in the same session, and adds one in a later session', async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-'));
      const { sut, ctx } = setup();
      const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000002.RW2');

      await sut.saveEdit(auth, asset.id, { edit: sessionEdit('session-1', 0.5) });
      await sut.saveEdit(auth, asset.id, { edit: sessionEdit('session-1', 1) });
      const response = await sut.saveEdit(auth, asset.id, { edit: sessionEdit('session-2', -1) });

      expect(response).toMatchObject({
        edits: [sessionEdit('session-1', 1), sessionEdit('session-2', -1)],
        currentId: 'session-2',
        unreadableReason: null,
        renderFailure: null,
      });
      expect(readSidecar(await readFile(join(folder.path, 'P1000002.xmp'), 'utf8'))).toMatchObject({
        edits: response.edits,
        currentId: 'session-2',
      });
    });

    it("keeps the edits when Immich's own sidecar write adds a rating", async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-'));
      const { sut, ctx } = setup();
      const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000003.RW2');
      const edit = sessionEdit('edit-1', 0.5);
      await sut.saveEdit(auth, asset.id, { edit });

      await ctx.get(MetadataRepository).writeTags(join(folder.path, 'P1000003.xmp'), { Rating: 5 });
      await sut.onAssetMetadataExtracted({ assetId: asset.id, userId: auth.user.id });

      await expect(sut.getEdits(auth, asset.id)).resolves.toMatchObject({
        edits: [edit],
        currentId: edit.id,
        unreadableReason: null,
        renderFailure: null,
      });
    });
  });

  describe('writing a sidecar', () => {
    it('saving Camera original clears the edited state an earlier save set', async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-'));
      const { sut, ctx } = setup();
      const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000010.RW2');
      await sut.saveEdit(auth, asset.id, { edit: sessionEdit('edited', 0.5) });
      await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({ isEdited: true });

      await sut.saveEdit(auth, asset.id, { edit: newEdit({ id: 'camera-original', name: '5 Dec 2026' }) });

      await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({ isEdited: false });
    });

    it("leaves Lightroom's sidecar exactly as it was, and nothing beside it, when the write fails halfway", async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-'));
      const { sut, ctx } = setup();
      const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000011.RW2');
      const sidecarPath = join(folder.path, 'P1000011.xmp');
      const lightroom =
        '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
        '<rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" ' +
        'crs:HasSettings="True" crs:Exposure2012="+0.40"/></rdf:RDF></x:xmpmeta>\n';
      await writeFile(sidecarPath, lightroom);
      // A crash mid-write: half the bytes reach the disk, then the write fails.
      vi.spyOn(ctx.get(StorageRepository), 'createOrOverwriteFile').mockImplementation(async (path, buffer) => {
        await writeFile(path, buffer.subarray(0, buffer.length / 2));
        throw new Error('The disk went away');
      });

      await expect(sut.saveEdit(auth, asset.id, { edit: sessionEdit('edit-1', 0.5) })).rejects.toThrow(
        'The disk went away',
      );

      await expect(readFile(sidecarPath, 'utf8')).resolves.toBe(lightroom);
      await expect(readdir(folder.path)).resolves.toEqual(['P1000011.RW2', 'P1000011.xmp']);
    });

    it('keeps both a save and a rename asked for at the same time', async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-'));
      const { sut, ctx } = setup();
      const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000012.RW2');
      await sut.saveEdit(auth, asset.id, { edit: sessionEdit('first', 0.5) });

      await Promise.all([
        sut.saveEdit(auth, asset.id, { edit: sessionEdit('second', 1) }),
        sut.renameEdit(auth, asset.id, 'first', { name: 'Warm print' }),
      ]);

      expect(readSidecar(await readFile(join(folder.path, 'P1000012.xmp'), 'utf8'))).toMatchObject({
        edits: [{ id: 'first', name: 'Warm print' }, { id: 'second' }],
        currentId: 'second',
      });
    });
  });

  describe('the cache', () => {
    it('is rebuilt from sidecars by a library scan after it is wiped', async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-'));
      const { sut, ctx } = setup();
      const first = await newOriginal(ctx, folder.path, 'P1000004.RW2');
      const second = await newOriginal(ctx, folder.path, 'IMG_0004.JPG');
      await sut.saveEdit(first.auth, first.asset.id, { edit: sessionEdit('a', 0.5) });
      await sut.saveEdit(first.auth, first.asset.id, { edit: sessionEdit('b', 1) });
      await sut.saveEdit(second.auth, second.asset.id, { edit: sessionEdit('c', -0.5) });
      const before = [await sut.getEdits(first.auth, first.asset.id), await sut.getEdits(second.auth, second.asset.id)];

      await ctx.database.deleteFrom('fotufilm_edit').execute();
      await ctx.database.deleteFrom('fotufilm_original').execute();
      await ctx.database.updateTable('asset').set({ isEdited: false }).execute();
      ctx.getMock(JobRepository).queue.mockClear();
      await sut.onJobSuccess({
        job: {
          name: JobName.LibrarySyncAssets,
          data: {
            libraryId: 'library',
            importPaths: [folder.path],
            exclusionPatterns: [],
            assetIds: [first.asset.id, second.asset.id],
            progressCounter: 0,
            totalAssets: 2,
          },
        },
      });

      await expect(
        Promise.all([sut.getEdits(first.auth, first.asset.id), sut.getEdits(second.auth, second.asset.id)]),
      ).resolves.toEqual(before);
      await expect(ctx.get(AssetRepository).getById(first.asset.id)).resolves.toMatchObject({ isEdited: true });
      expect(renderJobs(ctx.getMock(JobRepository))).toHaveLength(2);
    });

    it('keeps the cached edit of an unreadable sidecar, flags it, and leaves the file alone until the next save', async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-'));
      const { sut, ctx } = setup();
      const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000005.RW2');
      const sidecar = join(folder.path, 'P1000005.xmp');
      const saved = sessionEdit('session-1', 0.5);
      await sut.saveEdit(auth, asset.id, { edit: saved });
      const written = await readFile(sidecar, 'utf8');
      const broken = written.replace('<ff:Exposure>0.5<', '<ff:Exposure>bright<');
      await writeFile(sidecar, broken);
      ctx.getMock(JobRepository).queue.mockClear();

      await sut.onAssetMetadataExtracted({ assetId: asset.id, userId: auth.user.id });

      const flagged = await sut.getEdits(auth, asset.id);
      expect(flagged).toMatchObject({ edits: [saved], currentId: saved.id });
      expect(flagged.unreadableReason).toEqual(expect.any(String));
      expect(await readFile(sidecar, 'utf8')).toBe(broken);
      expect(renderJobs(ctx.getMock(JobRepository))).toEqual([]);

      const next = sessionEdit('session-2', 1);
      await expect(sut.saveEdit(auth, asset.id, { edit: next })).resolves.toMatchObject({
        edits: [saved, next],
        currentId: next.id,
        unreadableReason: null,
        renderFailure: null,
      });
      expect(readSidecar(await readFile(sidecar, 'utf8')).kind).toBe('edits');
    });

    it('refuses to save over a sidecar that is not XML, keeps the cached edit and flags the photo', async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-'));
      const { sut, ctx } = setup();
      const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000006.RW2');
      const sidecar = join(folder.path, 'P1000006.xmp');
      const saved = sessionEdit('session-1', 0.5);
      await sut.saveEdit(auth, asset.id, { edit: saved });
      const broken = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF>half a file';
      await writeFile(sidecar, broken);

      const refusal = await sut.saveEdit(auth, asset.id, { edit: sessionEdit('session-2', 1) }).catch((error) => error);

      expect(refusal).toBeInstanceOf(FotufilmSidecarUnreadableException);
      expect(refusal.getResponse()).toMatchObject({ code: FotufilmErrorCode.SidecarUnreadable, sidecarPath: sidecar });
      expect(await readFile(sidecar, 'utf8')).toBe(broken);
      const flagged = await sut.getEdits(auth, asset.id);
      expect(flagged).toMatchObject({ edits: [saved], currentId: saved.id });
      expect(flagged.unreadableReason).toContain(sidecar);
    });
  });
});
