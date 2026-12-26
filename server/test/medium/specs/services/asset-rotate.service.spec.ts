import { Kysely } from 'kysely';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { StorageCore } from 'src/cores/storage.core.js';
import { AssetEditAction } from 'src/dtos/editing.dto.js';
import { AssetFileType, AssetType, ChecksumAlgorithm, ExifOrientation, JobName } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetEditRepository } from 'src/repositories/asset-edit.repository.js';
import { AssetUploadRepository } from 'src/repositories/asset-upload.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LockRepository } from 'src/repositories/lock.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { PersonRepository } from 'src/repositories/person.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { DB } from 'src/schema/index.js';
import { AssetService } from 'src/services/asset.service.js';
import { applyPatches } from 'src/utils/rotate-file.js';
import { newMediumService, testAssetsDir } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

const TAGGED = 'metadata/faces/portrait-orientation-6.jpg';
const UNTAGGED = 'formats/jpg/el_torcal_rocks.jpg';
const NO_ORIENTATION = 'formats/png/density_plot.png';

let database: Kysely<DB>;
let folder: string;

const metadata = new MetadataRepository(LoggingRepository.create());
const sha1 = (file: Buffer) => createHash('sha1').update(file).digest();
const orientationOf = async (path: string) => {
  const tags = await metadata.readTags(path);
  return tags.Orientation;
};

const setup = async () => {
  const { sut, ctx } = newMediumService(AssetService, {
    database,
    real: [
      AccessRepository,
      AssetEditRepository,
      AssetRepository,
      AssetUploadRepository,
      CryptoRepository,
      PersonRepository,
      StorageRepository,
    ],
    mock: [JobRepository, LockRepository, LoggingRepository, ResourceRepository],
  });
  ctx.getMock(JobRepository).queue.mockResolvedValue();
  ctx.getMock(LockRepository).lock.mockResolvedValue({ [Symbol.asyncDispose]: () => Promise.resolve() } as never);
  const { user } = await ctx.newUser();

  const newFile = async (name: string, options: { isExternal?: boolean; livePhotoVideoId?: string } = {}) => {
    const originalPath = join(folder, `${factory.uuid()}-${basename(name)}`);
    await copyFile(resolve(testAssetsDir, name), originalPath);
    const before = await readFile(originalPath);
    const { asset } = await ctx.newAsset({
      ownerId: user.id,
      originalPath,
      type: /\.(mp4|mov)$/.test(name) ? AssetType.Video : AssetType.Image,
      livePhotoVideoId: options.livePhotoVideoId,
      isExternal: options.isExternal,
      checksum: options.isExternal ? sha1(Buffer.from(`path:${originalPath}`)) : sha1(before),
      checksumAlgorithm: options.isExternal ? ChecksumAlgorithm.sha1Path : ChecksumAlgorithm.sha1File,
    });
    await ctx.newExif({ assetId: asset.id, exifImageWidth: 100, exifImageHeight: 100 });
    return { asset, before, originalPath };
  };

  const checksumOf = async (id: string) => {
    const asset = await database.selectFrom('asset').select('checksum').where('id', '=', id).executeTakeFirstOrThrow();
    return asset.checksum;
  };

  return { sut, ctx, user, auth: factory.auth({ user: { id: user.id } }), newFile, checksumOf };
};

beforeAll(async () => {
  database = await getKyselyDB();
  folder = await mkdtemp(join(tmpdir(), 'rotate-'));
  StorageCore.setMediaLocation('/data');
});

afterAll(() => rm(folder, { recursive: true, force: true }));

describe('rotateAsset', () => {
  it.each([
    { name: TAGGED, orientation: ExifOrientation.Rotate180 },
    { name: UNTAGGED, orientation: ExifOrientation.Rotate90CW },
  ])('should turn an uploaded file and send what changed: $name', async ({ name, orientation }) => {
    const { sut, ctx, auth, newFile, checksumOf } = await setup();
    const { asset, before, originalPath } = await newFile(name);

    const { checksum, patches } = await sut.rotateAsset(auth, asset.id, { angle: 90 });

    const after = await readFile(originalPath);
    expect(await orientationOf(originalPath)).toBe(orientation);
    expect(checksum).toBe(sha1(after).toString('base64'));
    expect(await checksumOf(asset.id)).toEqual(sha1(after));
    const received = patches.map((patch) => ({ ...patch, bytes: Buffer.from(patch.bytes, 'base64') }));
    expect(applyPatches(before, received).equals(after)).toBe(true);
    await expect(ctx.get(AssetEditRepository).getAll(asset.id)).resolves.toEqual([]);
    expect(ctx.getMock(JobRepository).queue).toHaveBeenCalledWith({
      name: JobName.AssetExtractMetadata,
      data: { id: asset.id, source: 'rotate' },
    });
  });

  it('should still find the asset by every checksum its file had', async () => {
    const { sut, ctx, user, auth, newFile } = await setup();
    const { asset, before, originalPath } = await newFile(TAGGED);
    await sut.rotateAsset(auth, asset.id, { angle: 90 });
    const between = await readFile(originalPath);
    await sut.rotateAsset(auth, asset.id, { angle: 90 });

    const { user: other } = await ctx.newUser();
    const find = (ownerId: string, file: Buffer) =>
      ctx.get(AssetRepository).getUploadAssetIdByChecksum(ownerId, sha1(file));
    for (const file of [before, between, await readFile(originalPath)]) {
      await expect(find(user.id, file)).resolves.toBe(asset.id);
      await expect(find(other.id, file)).resolves.toBeUndefined();
    }
  });

  it('should not complete a resumable upload of the file from before', async () => {
    const { sut, ctx, user, auth, newFile } = await setup();
    const { asset, before } = await newFile(TAGGED);
    await sut.rotateAsset(auth, asset.id, { angle: 90 });
    const { upload } = await ctx.newUpload({ ownerId: user.id, checksum: sha1(before) });

    const { duplicateId } = await ctx.get(AssetUploadRepository).complete(upload.id, AssetType.Image);

    expect(duplicateId).toBe(asset.id);
  });

  it('should keep the checksum of an external file, which is that of its path', async () => {
    const { sut, auth, newFile, checksumOf } = await setup();
    const { asset, originalPath } = await newFile(TAGGED, { isExternal: true });

    await sut.rotateAsset(auth, asset.id, { angle: 270 });

    expect(await orientationOf(originalPath)).toBe(ExifOrientation.Horizontal);
    expect(await checksumOf(asset.id)).toEqual(asset.checksum);
  });

  it('should let backups see the change without moving the photo to today', async () => {
    const { sut, auth, newFile } = await setup();
    const { asset, originalPath } = await newFile(TAGGED);
    const modified = new Date('2020-05-01T10:00:00Z');
    await utimes(originalPath, modified, modified);

    await sut.rotateAsset(auth, asset.id, { angle: 90 });

    expect(await stat(originalPath)).toMatchObject({ mtime: new Date('2020-05-01T10:00:01Z') });
  });

  it('should turn the orientation a sidecar repeats', async () => {
    const { sut, ctx, auth, newFile } = await setup();
    const { asset, originalPath } = await newFile(TAGGED);
    const sidecar = `${originalPath}.xmp`;
    await writeFile(sidecar, '<rdf:Description tiff:Orientation="6" xmp:Rating="4"/>');
    await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Sidecar, path: sidecar });

    await sut.rotateAsset(auth, asset.id, { angle: 90 });

    expect(await readFile(sidecar, 'utf8')).toBe('<rdf:Description tiff:Orientation="3" xmp:Rating="4"/>');
  });

  it('should turn both files of a live photo', async () => {
    const { sut, auth, newFile, checksumOf } = await setup();
    const video = await newFile('videos/train.mov');
    const photo = await newFile('formats/heic/IMG_2682.heic', { livePhotoVideoId: video.asset.id });

    await sut.rotateAsset(auth, photo.asset.id, { angle: 90 });

    for (const { asset, before, originalPath } of [video, photo]) {
      const after = await readFile(originalPath);
      expect(after.equals(before)).toBe(false);
      expect(await checksumOf(asset.id)).toEqual(sha1(after));
    }
  });

  it.each([
    { angle: 90, box: [50, 10, 80, 30], size: [100, 200] },
    { angle: 180, box: [170, 50, 190, 80], size: [200, 100] },
    { angle: 270, box: [20, 170, 50, 190], size: [100, 200] },
  ])('should move the faces with a turn of $angle', async ({ angle, box, size }) => {
    const { sut, ctx, auth, newFile } = await setup();
    const { asset } = await newFile(TAGGED);
    await ctx.newAssetFace({
      assetId: asset.id,
      imageWidth: 200,
      imageHeight: 100,
      boundingBoxX1: 10,
      boundingBoxY1: 20,
      boundingBoxX2: 30,
      boundingBoxY2: 50,
    });

    await sut.rotateAsset(auth, asset.id, { angle });

    const face = await database
      .selectFrom('asset_face')
      .selectAll()
      .where('assetId', '=', asset.id)
      .executeTakeFirstOrThrow();
    expect([face.boundingBoxX1, face.boundingBoxY1, face.boundingBoxX2, face.boundingBoxY2]).toEqual(box);
    expect([face.imageWidth, face.imageHeight]).toEqual(size);
  });

  it('should keep the turn as an edit when the format has no orientation', async () => {
    const { sut, ctx, auth, newFile } = await setup();
    const { asset, before, originalPath } = await newFile(NO_ORIENTATION);

    await expect(sut.rotateAsset(auth, asset.id, { angle: 90 })).resolves.toEqual({
      checksum: sha1(before).toString('base64'),
      patches: [],
    });

    expect(await readFile(originalPath)).toEqual(before);
    const edits = await ctx.get(AssetEditRepository).getAll(asset.id);
    expect(edits).toEqual([expect.objectContaining({ action: AssetEditAction.Rotate, parameters: { angle: 90 } })]);
  });

  it('should leave the file of an edited photo alone', async () => {
    const { sut, ctx, auth, newFile } = await setup();
    const { asset, before, originalPath } = await newFile(TAGGED);
    const crop = { action: AssetEditAction.Crop, parameters: { x: 0, y: 0, width: 10, height: 10 } };
    await ctx.newEdits(asset.id, { edits: [crop] });

    await sut.rotateAsset(auth, asset.id, { angle: 90 });

    expect(await readFile(originalPath)).toEqual(before);
    const edits = await ctx.get(AssetEditRepository).getAll(asset.id);
    expect(edits.map(({ action }) => action)).toEqual([AssetEditAction.Crop, AssetEditAction.Rotate]);
  });

  it('should refuse a file that is not the one uploaded', async () => {
    const { sut, auth, newFile, checksumOf } = await setup();
    const { asset, originalPath } = await newFile(TAGGED);
    const damaged = Buffer.concat([await readFile(originalPath), Buffer.from('x')]);
    await writeFile(originalPath, damaged);

    await expect(sut.rotateAsset(auth, asset.id, { angle: 90 })).rejects.toThrow('not the one that was uploaded');

    expect(await readFile(originalPath)).toEqual(damaged);
    expect(await checksumOf(asset.id)).toEqual(asset.checksum);
  });

  it('should go back to the old checksum when the file cannot be written', async () => {
    const { sut, ctx, auth, newFile, checksumOf } = await setup();
    const { asset } = await newFile(TAGGED);
    vi.spyOn(ctx.get(StorageRepository), 'patchFile').mockRejectedValue(new Error('EROFS'));

    await expect(sut.rotateAsset(auth, asset.id, { angle: 90 })).rejects.toThrow('EROFS');

    expect(await checksumOf(asset.id)).toEqual(asset.checksum);
  });

  it('should refuse when the turned file is already another asset', async () => {
    const { sut, ctx, user, auth, newFile } = await setup();
    const first = await newFile(TAGGED);
    await sut.rotateAsset(auth, first.asset.id, { angle: 90 });
    const twin = await readFile(first.originalPath);
    await database.deleteFrom('asset').where('id', '=', first.asset.id).execute();
    await ctx.newAsset({ ownerId: user.id, checksum: sha1(twin) });
    const { asset, before, originalPath } = await newFile(TAGGED);

    await expect(sut.rotateAsset(auth, asset.id, { angle: 90 })).rejects.toThrow('already have');

    expect(await readFile(originalPath)).toEqual(before);
  });
});
