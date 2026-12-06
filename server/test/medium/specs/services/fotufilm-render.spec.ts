import { newEdit } from '@immich/edit-model';
import { Kysely } from 'kysely';
import { existsSync } from 'node:fs';
import { mkdtempDisposable, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { StorageCore } from 'src/cores/storage.core.js';
import { AssetFileType, AssetType, JobName, JobStatus } from 'src/enum.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import { FotufilmRenderRepository, RenderError } from 'src/repositories/fotufilm-render.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MediaRepository } from 'src/repositories/media.repository.js';
import { OcrRepository } from 'src/repositories/ocr.repository.js';
import { PersonRepository } from 'src/repositories/person.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { DB } from 'src/schema/index.js';
import { MediaService } from 'src/services/media.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { getKyselyDB, newRandomImage } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const medium = newMediumService(MediaService, {
    database: defaultDatabase,
    real: [
      AssetRepository,
      AssetJobRepository,
      ConfigRepository,
      FotufilmEditRepository,
      MediaRepository,
      OcrRepository,
      PersonRepository,
      StorageRepository,
      SystemMetadataRepository,
    ],
    mock: [EventRepository, FotufilmRenderRepository, JobRepository, LoggingRepository],
  });
  medium.ctx.getMock(JobRepository).queue.mockResolvedValue();
  return medium;
};

/** What immich-render returns: a 16-bit RGB PNG, here a flat colour the original never has. */
const rendered = () =>
  sharp({ create: { width: 96, height: 64, channels: 3, background: { r: 200, g: 40, b: 30 } } })
    .toColourspace('rgb16')
    .png()
    .toBuffer();

const editedOriginal = async (ctx: ReturnType<typeof setup>['ctx'], folder: string) => {
  StorageCore.setMediaLocation(join(folder, 'media'));
  const originalPath = join(folder, 'IMG_0001.png');
  await writeFile(originalPath, newRandomImage());
  const { user } = await ctx.newUser();
  const { asset } = await ctx.newAsset({
    ownerId: user.id,
    originalPath,
    originalFileName: 'IMG_0001.png',
    type: AssetType.Image,
    isEdited: true,
  });
  await ctx.newExif({ assetId: asset.id, exifImageWidth: 1, exifImageHeight: 1 });
  const edit = newEdit({ id: 'edit-1', name: '5 Dec 2026' });
  edit.parts.light.exposure = 0.5;
  await ctx.get(FotufilmEditRepository).replaceAll(asset.id, { edits: [edit], currentId: edit.id });
  return { asset, edit, originalPath };
};

const editedFiles = (ctx: ReturnType<typeof setup>['ctx'], assetId: string) =>
  ctx.database
    .selectFrom('asset_file')
    .select(['type', 'path'])
    .where('assetId', '=', assetId)
    .where('isEdited', '=', true)
    .orderBy('type')
    .execute();

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe('the render seam', () => {
  it("makes Immich's edited thumbnail, preview and full-size files from immich-render's image of the current edit", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-render-'));
    const { sut, ctx } = setup();
    const { asset, edit, originalPath } = await editedOriginal(ctx, folder.path);
    ctx.getMock(FotufilmRenderRepository).render.mockResolvedValue({ image: await rendered(), profileFallback: null });

    await sut.handleAssetEditThumbnailGeneration({ id: asset.id });

    expect(ctx.getMock(FotufilmRenderRepository).render).toHaveBeenCalledExactlyOnceWith({ originalPath, edit });
    const files = await editedFiles(ctx, asset.id);
    expect(files.map(({ type }) => type)).toEqual([
      AssetFileType.FullSize,
      AssetFileType.Preview,
      AssetFileType.Thumbnail,
    ]);
    const preview = files.find(({ type }) => type === AssetFileType.Preview)!;
    const { dominant } = await sharp(preview.path).stats();
    expect(dominant).toEqual({ r: 200, g: 40, b: 24 });
    await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({ width: 96, height: 64 });
  });

  it('keeps the previous edited files when a render fails', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-render-'));
    const { sut, ctx } = setup();
    const { asset } = await editedOriginal(ctx, folder.path);
    ctx.getMock(FotufilmRenderRepository).render.mockResolvedValue({ image: await rendered(), profileFallback: null });
    await sut.handleAssetEditThumbnailGeneration({ id: asset.id });
    const before = await editedFiles(ctx, asset.id);

    ctx.getMock(FotufilmRenderRepository).render.mockRejectedValue(new Error('render-failed'));
    await expect(sut.handleAssetEditThumbnailGeneration({ id: asset.id })).rejects.toThrow('render-failed');

    await expect(editedFiles(ctx, asset.id)).resolves.toEqual(before);
    expect(before.every(({ path }) => existsSync(path))).toBe(true);
  });

  it('records an original immich-render refuses for good, keeps the edited files, ends the job, and clears it once a render succeeds', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-render-'));
    const { sut, ctx } = setup();
    const { asset } = await editedOriginal(ctx, folder.path);
    const render = ctx.getMock(FotufilmRenderRepository).render;
    render.mockResolvedValue({ image: await rendered(), profileFallback: null });
    await sut.handleAssetEditThumbnailGeneration({ id: asset.id });
    const before = await editedFiles(ctx, asset.id);

    render.mockRejectedValue(new RenderError('original-too-large', 'The original is over 30 megapixels', 422));
    await expect(sut.handleAssetEditThumbnailGeneration({ id: asset.id })).resolves.toBe(JobStatus.Failed);

    expect(render).toHaveBeenCalledTimes(2);
    await expect(editedFiles(ctx, asset.id)).resolves.toEqual(before);
    await expect(ctx.get(FotufilmEditRepository).getState(asset.id)).resolves.toMatchObject({
      renderFailure: { code: 'original-too-large', message: 'The original is over 30 megapixels' },
    });

    render.mockResolvedValue({ image: await rendered(), profileFallback: null });
    await expect(sut.handleAssetEditThumbnailGeneration({ id: asset.id })).resolves.toBe(JobStatus.Success);
    await expect(ctx.get(FotufilmEditRepository).getState(asset.id)).resolves.toMatchObject({ renderFailure: null });
  });

  it("never calls immich-render from the original's own thumbnail job, and keeps the edited files", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-render-'));
    const { sut, ctx } = setup();
    const { asset } = await editedOriginal(ctx, folder.path);
    const render = ctx.getMock(FotufilmRenderRepository).render;
    render.mockResolvedValue({ image: await rendered(), profileFallback: null });
    await sut.handleAssetEditThumbnailGeneration({ id: asset.id });
    const edited = await editedFiles(ctx, asset.id);
    const { thumbhash } = (await ctx.get(AssetRepository).getById(asset.id))!;
    render.mockReset();
    render.mockRejectedValue(new Error('immich-render is down'));

    await expect(sut.handleGenerateThumbnails({ id: asset.id })).resolves.toBe(JobStatus.Success);

    expect(render).not.toHaveBeenCalled();
    await expect(editedFiles(ctx, asset.id)).resolves.toEqual(edited);
    const originals = await ctx.database
      .selectFrom('asset_file')
      .select('type')
      .where('assetId', '=', asset.id)
      .where('isEdited', '=', false)
      .orderBy('type')
      .execute();
    expect(originals.map(({ type }) => type)).toEqual([AssetFileType.Preview, AssetFileType.Thumbnail]);
    await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({ thumbhash });
  });

  it('renders an edited original once when every thumbnail is regenerated', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-render-'));
    const { sut, ctx } = setup();
    const { asset } = await editedOriginal(ctx, folder.path);
    const render = ctx.getMock(FotufilmRenderRepository).render;
    render.mockResolvedValue({ image: await rendered(), profileFallback: null });
    const queueAll = ctx.getMock(JobRepository).queueAll;
    queueAll.mockResolvedValue();

    await sut.handleQueueGenerateThumbnails({ force: true });
    const jobs = queueAll.mock.calls
      .flatMap(([items]) => items)
      .filter((item) => (item.data as { id?: string } | undefined)?.id === asset.id);
    for (const job of jobs) {
      if (job.name === JobName.AssetGenerateThumbnails) {
        await sut.handleGenerateThumbnails(job.data);
      } else if (job.name === JobName.AssetEditThumbnailGeneration) {
        await sut.handleAssetEditThumbnailGeneration(job.data);
      }
    }

    expect(render).toHaveBeenCalledTimes(1);
  });

  it("records a camera profile immich-render could not use, and clears it once a render uses the edit's own", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-render-'));
    const { sut, ctx } = setup();
    const { asset } = await editedOriginal(ctx, folder.path);
    const render = ctx.getMock(FotufilmRenderRepository).render;
    const profileFallback = {
      profile: 'Adobe Standard',
      code: 'profile-unavailable' as const,
      reason: 'No profiles folder',
    };
    render.mockResolvedValue({ image: await rendered(), profileFallback });

    await expect(sut.handleAssetEditThumbnailGeneration({ id: asset.id })).resolves.toBe(JobStatus.Success);

    await expect(ctx.get(FotufilmEditRepository).getState(asset.id)).resolves.toMatchObject({ profileFallback });
    expect(await editedFiles(ctx, asset.id)).toHaveLength(3);

    render.mockResolvedValue({ image: await rendered(), profileFallback: null });
    await sut.handleAssetEditThumbnailGeneration({ id: asset.id });
    await expect(ctx.get(FotufilmEditRepository).getState(asset.id)).resolves.toMatchObject({ profileFallback: null });
  });

  it("records a lens correction immich-render could not use, and clears it once a render uses the edit's own", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-render-'));
    const { sut, ctx } = setup();
    const { asset } = await editedOriginal(ctx, folder.path);
    const render = ctx.getMock(FotufilmRenderRepository).render;
    const lensFallback = {
      profile: 'Adobe (EXAMPLE 55-200mm F4-5.6 TELE)',
      used: 'built-in' as const,
      usedName: null,
      code: 'lens-unavailable' as const,
      reason: 'No such lens profile',
    };
    render.mockResolvedValue({ image: await rendered(), profileFallback: null, lensFallback });

    await expect(sut.handleAssetEditThumbnailGeneration({ id: asset.id })).resolves.toBe(JobStatus.Success);

    await expect(ctx.get(FotufilmEditRepository).getState(asset.id)).resolves.toMatchObject({ lensFallback });
    expect(await editedFiles(ctx, asset.id)).toHaveLength(3);

    render.mockResolvedValue({ image: await rendered(), profileFallback: null });
    await sut.handleAssetEditThumbnailGeneration({ id: asset.id });
    await expect(ctx.get(FotufilmEditRepository).getState(asset.id)).resolves.toMatchObject({ lensFallback: null });
  });

  it('removes the edited files without asking immich-render once Camera original is current', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-render-'));
    const { sut, ctx } = setup();
    const { asset } = await editedOriginal(ctx, folder.path);
    const render = ctx.getMock(FotufilmRenderRepository).render;
    render.mockResolvedValue({ image: await rendered(), profileFallback: null });
    await sut.handleAssetEditThumbnailGeneration({ id: asset.id });
    expect(await editedFiles(ctx, asset.id)).toHaveLength(3);
    const original = newEdit({ id: 'camera-original', name: 'Camera original' });
    const { edits } = await ctx.get(FotufilmEditRepository).getEdits(asset.id);
    await ctx.get(FotufilmEditRepository).replaceAll(asset.id, { edits: [...edits, original], currentId: original.id });
    render.mockClear();

    await expect(sut.handleAssetEditThumbnailGeneration({ id: asset.id })).resolves.toBe(JobStatus.Success);

    expect(render).not.toHaveBeenCalled();
    await expect(editedFiles(ctx, asset.id)).resolves.toEqual([]);
  });

  it('leaves the fork no trace for an original with no edit of its own', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-render-'));
    const { sut, ctx } = setup();
    StorageCore.setMediaLocation(join(folder.path, 'media'));
    const originalPath = join(folder.path, 'IMG_0002.png');
    await writeFile(originalPath, newRandomImage());
    const { user } = await ctx.newUser();
    const { asset } = await ctx.newAsset({ ownerId: user.id, originalPath, type: AssetType.Image });
    await ctx.newExif({ assetId: asset.id, exifImageWidth: 1, exifImageHeight: 1 });

    await sut.handleAssetEditThumbnailGeneration({ id: asset.id });

    expect(ctx.getMock(FotufilmRenderRepository).render).not.toHaveBeenCalled();
    await expect(ctx.get(FotufilmEditRepository).getState(asset.id)).resolves.toBeUndefined();
  });
});
