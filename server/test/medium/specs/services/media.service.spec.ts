import { Kysely } from 'kysely';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { StorageCore } from 'src/cores/storage.core.js';
import { AssetEditAction } from 'src/dtos/editing.dto.js';
import { AssetFileType, AssetType, JobStatus } from 'src/enum.js';
import { AssetEditRepository } from 'src/repositories/asset-edit.repository.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MediaRepository } from 'src/repositories/media.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { DB } from 'src/schema/index.js';
import { MediaService } from 'src/services/media.service.js';
import { ExifTestContext, newMediumService, testAssetsDir } from 'test/medium.factory.js';
import { mockEnvData } from 'test/repositories/config.repository.mock.js';
import { getKyselyDB } from 'test/utils.js';

let database: Kysely<DB>;
let mediaLocation: string;

const setup = () => {
  const { sut, ctx } = newMediumService(MediaService, {
    database,
    real: [
      AssetEditRepository,
      AssetJobRepository,
      AssetRepository,
      MediaRepository,
      StorageRepository,
      SystemMetadataRepository,
    ],
    mock: [ConfigRepository, JobRepository, LoggingRepository],
  });

  ctx.getMock(ConfigRepository).getEnv.mockReturnValue(mockEnvData({}));
  ctx.getMock(JobRepository).queue.mockResolvedValue();

  return { sut, ctx };
};

const newExtractedVideo = async (fileName: string) => {
  const exif = new ExifTestContext(database);
  const { user } = await exif.newUser();
  const originalPath = resolve(testAssetsDir, 'videos', fileName);
  const { asset } = await exif.newAsset({ ownerId: user.id, originalPath, type: AssetType.Video });
  await exif.sut.handleMetadataExtraction({ id: asset.id });
  return asset;
};

const probeVideo = async (media: MediaRepository, path: string) => {
  const { videoStreams } = await media.probe(path);
  return videoStreams[0];
};

const getEncodedVideo = (assetId: string) =>
  database
    .selectFrom('asset_file')
    .select('path')
    .where('assetId', '=', assetId)
    .where('type', '=', AssetFileType.EncodedVideo)
    .executeTakeFirst();

beforeAll(async () => {
  database = await getKyselyDB();
  mediaLocation = await mkdtemp(join(tmpdir(), 'immich-media-'));
  StorageCore.setMediaLocation(mediaLocation);
});

afterAll(async () => {
  await rm(mediaLocation, { recursive: true, force: true });
});

describe(MediaService.name, () => {
  describe('handleAssetEditThumbnailGeneration', () => {
    it('should turn a video without re-encoding it or touching the original, and turn it back', async () => {
      const { sut, ctx } = setup();
      const asset = await newExtractedVideo('eiffel-tower.mp4');
      const media = ctx.get(MediaRepository);
      const assets = ctx.get(AssetRepository);
      const before = await probeVideo(media, asset.originalPath);
      const originalBytes = await readFile(asset.originalPath);
      const original = await assets.getById(asset.id);

      await ctx
        .get(AssetEditRepository)
        .replaceAll(asset.id, [{ action: AssetEditAction.Rotate, parameters: { angle: 90 } }]);
      await expect(sut.handleAssetEditThumbnailGeneration({ id: asset.id })).resolves.toBe(JobStatus.Success);

      const { editedVideoPath } = (await assets.getForVideo(asset.id))!;
      const after = await probeVideo(media, editedVideoPath!);
      expect(after).toMatchObject({ codecName: before.codecName, frameCount: before.frameCount });
      expect((before.rotation - after.rotation + 360) % 360).toBe(90);
      await expect(readFile(asset.originalPath)).resolves.toEqual(originalBytes);
      const turned = await assets.getById(asset.id);
      expect([turned!.width, turned!.height]).toEqual([original!.height, original!.width]);

      await ctx.get(AssetEditRepository).replaceAll(asset.id, []);
      await expect(sut.handleAssetEditThumbnailGeneration({ id: asset.id })).resolves.toBe(JobStatus.Success);

      await expect(assets.getForVideo(asset.id)).resolves.toMatchObject({ editedVideoPath: null });
      const restored = await assets.getById(asset.id);
      expect([restored!.width, restored!.height]).toEqual([original!.width, original!.height]);
    });
  });

  describe('handleVideoConversion', () => {
    it('should remux a fragmented mp4 into one with a sample index', async () => {
      const { sut, ctx } = setup();
      const asset = await newExtractedVideo('fragmented.mp4');

      await expect(sut.handleVideoConversion({ id: asset.id })).resolves.toBe(JobStatus.Success);

      const encodedVideo = await getEncodedVideo(asset.id);
      const { videoStreams } = await ctx.get(MediaRepository).probe(encodedVideo!.path);
      expect(videoStreams[0].frameCount).toBe(62);
    });

    it('should not remux a regular mp4', async () => {
      const { sut } = setup();
      const asset = await newExtractedVideo('eiffel-tower.mp4');

      await expect(sut.handleVideoConversion({ id: asset.id })).resolves.toBe(JobStatus.Skipped);

      await expect(getEncodedVideo(asset.id)).resolves.toBeUndefined();
    });
  });
});
