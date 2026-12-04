import { newEdit } from '@immich/edit-model';
import { Kysely } from 'kysely';
import { existsSync } from 'node:fs';
import { mkdtempDisposable, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { StorageCore } from 'src/cores/storage.core.js';
import { AssetFileType, AssetType } from 'src/enum.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import { FotufilmRenderRepository } from 'src/repositories/fotufilm-render.repository.js';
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
    ctx.getMock(FotufilmRenderRepository).render.mockResolvedValue(await rendered());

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
    ctx.getMock(FotufilmRenderRepository).render.mockResolvedValue(await rendered());
    await sut.handleAssetEditThumbnailGeneration({ id: asset.id });
    const before = await editedFiles(ctx, asset.id);

    ctx.getMock(FotufilmRenderRepository).render.mockRejectedValue(new Error('render-failed'));
    await expect(sut.handleAssetEditThumbnailGeneration({ id: asset.id })).rejects.toThrow('render-failed');

    await expect(editedFiles(ctx, asset.id)).resolves.toEqual(before);
    expect(before.every(({ path }) => existsSync(path))).toBe(true);
  });
});
