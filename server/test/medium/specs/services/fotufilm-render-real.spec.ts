import { newEdit } from '@immich/edit-model';
import { Kysely } from 'kysely';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { StorageCore } from 'src/cores/storage.core.js';
import { AssetFileType, AssetType } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import { FotufilmRenderRepository } from 'src/repositories/fotufilm-render.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MediaRepository } from 'src/repositories/media.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { OcrRepository } from 'src/repositories/ocr.repository.js';
import { PersonRepository } from 'src/repositories/person.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { DB } from 'src/schema/index.js';
import { FotufilmService } from 'src/services/fotufilm.service.js';
import { MediaService } from 'src/services/media.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

// Immich fork: a save in the app producing Immich's edited files through the real immich-render
// container, with nothing faked behind the render seam. Opt-in, since it needs the container: see
// AGENTS.md "Opt-in checks". IMMICH_RENDER_TEST_URL is the container's address and
// IMMICH_RENDER_TEST_ORIGINALS the host folder it mounts at /photos. The first original is synthetic;
// the second, a camera raw from the fixtures directory, is read and never written.

const renderUrl = process.env.IMMICH_RENDER_TEST_URL;
const originals = process.env.IMMICH_RENDER_TEST_ORIGINALS;

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const fotufilm = newMediumService(FotufilmService, {
    database: defaultDatabase,
    real: [AccessRepository, AssetRepository, FotufilmEditRepository, MetadataRepository, StorageRepository],
    mock: [EventRepository, FotufilmRenderRepository, JobRepository, LoggingRepository],
  });
  fotufilm.ctx.getMock(JobRepository).queue.mockResolvedValue();
  const media = newMediumService(MediaService, {
    database: defaultDatabase,
    real: [
      AssetRepository,
      AssetJobRepository,
      ConfigRepository,
      FotufilmEditRepository,
      FotufilmRenderRepository,
      MediaRepository,
      OcrRepository,
      PersonRepository,
      StorageRepository,
      SystemMetadataRepository,
    ],
    mock: [EventRepository, JobRepository, LoggingRepository],
  });
  media.ctx.getMock(JobRepository).queue.mockResolvedValue();
  return { fotufilm: fotufilm.sut, media: media.sut, ctx: fotufilm.ctx };
};

/** A grey ramp over six colour patches, as a camera JPEG would come: sRGB, 8-bit. */
const syntheticJpeg = () => {
  const width = 1200;
  const height = 800;
  const patches = [
    [194, 150, 130],
    [98, 122, 157],
    [87, 108, 67],
    [175, 54, 60],
    [231, 199, 31],
    [56, 61, 150],
  ];
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rgb =
        y < height / 2
          ? [0, 0, 0].map(() => Math.round((x / (width - 1)) * 255))
          : patches[Math.floor((x / width) * patches.length)];
      pixels.set(rgb, (y * width + x) * 3);
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 92 })
    .toBuffer();
};

const meanOf = async (path: string) => {
  const { channels } = await sharp(path).stats();
  return (channels[0].mean + channels[1].mean + channels[2].mean) / 3;
};

/** The ICC profile's description (its `desc` tag, ICC v2 text or v4 multi-localised). */
const iccDescription = async (path: string) => {
  const { icc } = await sharp(path).metadata();
  if (!icc) {
    return '';
  }
  const tags = icc.readUInt32BE(128);
  for (let index = 0; index < tags; index++) {
    const at = 132 + index * 12;
    if (icc.toString('ascii', at, at + 4) !== 'desc') {
      continue;
    }
    const offset = icc.readUInt32BE(at + 4);
    const type = icc.toString('ascii', offset, offset + 4);
    if (type === 'desc') {
      const length = icc.readUInt32BE(offset + 8);
      return icc.toString('latin1', offset + 12, offset + 12 + length - 1);
    }
    if (type === 'mluc') {
      const length = icc.readUInt32BE(offset + 20);
      const start = offset + icc.readUInt32BE(offset + 24);
      return Buffer.from(icc.subarray(start, start + length))
        .swap16()
        .toString('utf16le');
    }
  }
  return '';
};

const filesOf = (ctx: ReturnType<typeof setup>['ctx'], assetId: string, isEdited: boolean) =>
  ctx.database
    .selectFrom('asset_file')
    .select(['type', 'path'])
    .where('assetId', '=', assetId)
    .where('isEdited', '=', isEdited)
    .orderBy('type')
    .execute();

describe.runIf(renderUrl)('saving an edit renders through the real immich-render', () => {
  beforeAll(async () => {
    expect(originals, 'IMMICH_RENDER_TEST_ORIGINALS must name the folder the container mounts at /photos').toBeTruthy();
    const health = await fetch(`${renderUrl}/health`).catch((error: unknown) => error);
    expect(health, `immich-render is not reachable at ${renderUrl}`).toBeInstanceOf(Response);
    defaultDatabase = await getKyselyDB();
  });

  it("writes Immich's edited thumbnail, preview and full-size files, brighter than the original's, in Display P3", async () => {
    const media = await mkdtemp(join(tmpdir(), 'fotufilm-real-media-'));
    const folder = join(originals!, `fotufilm-real-${Date.now()}`);
    await mkdir(folder);
    process.env.IMMICH_RENDER_URL = renderUrl;
    process.env.IMMICH_RENDER_ORIGINALS_MAP = `${originals}=/photos`;
    try {
      StorageCore.setMediaLocation(media);
      const { fotufilm, media: thumbnails, ctx } = setup();
      const originalPath = join(folder, 'synthetic.jpg');
      await sharp(await syntheticJpeg()).toFile(originalPath);
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({
        ownerId: user.id,
        originalPath,
        originalFileName: 'synthetic.jpg',
        type: AssetType.Image,
      });
      await ctx.newExif({ assetId: asset.id, exifImageWidth: 1200, exifImageHeight: 800 });
      await thumbnails.handleGenerateThumbnails({ id: asset.id });
      const unedited = await filesOf(ctx, asset.id, false);

      const edit = newEdit({ id: 'real-render', name: 'n' });
      edit.parts.light.exposure = 1;
      await fotufilm.saveEdit(factory.auth({ user }), asset.id, { edit });
      await thumbnails.handleAssetEditThumbnailGeneration({ id: asset.id });

      const edited = await filesOf(ctx, asset.id, true);
      expect(edited.map(({ type }) => type)).toEqual([
        AssetFileType.FullSize,
        AssetFileType.Preview,
        AssetFileType.Thumbnail,
      ]);
      expect(edited.every(({ path }) => existsSync(path))).toBe(true);
      const editedPreview = edited.find(({ type }) => type === AssetFileType.Preview)!.path;
      const uneditedPreview = unedited.find(({ type }) => type === AssetFileType.Preview)!.path;
      expect(await meanOf(editedPreview)).toBeGreaterThan((await meanOf(uneditedPreview)) + 10);
      for (const { path } of edited) {
        expect(await iccDescription(path), path).toMatch(/P3/);
      }
      await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({ width: 1200, height: 800 });
    } finally {
      delete process.env.IMMICH_RENDER_URL;
      delete process.env.IMMICH_RENDER_ORIGINALS_MAP;
      await rm(folder, { recursive: true, force: true });
      await rm(media, { recursive: true, force: true });
    }
  }, 600_000);

  /**
  A camera raw from the fixtures directory (its path under IMMICH_RENDER_TEST_ORIGINALS, default
  `originals/d3200.nef`), rendered with Adobe Standard from the container's profiles folder. Needs
  IMMICH_RENDER_TEST_ORIGINALS to be the fixtures directory and the container to mount this Mac's
  Camera Raw folder as its profiles folder; fails, naming which, when either is missing.
  */
  it("renders Immich's files with Adobe Standard from the real profile, unlike Camera default", async () => {
    const raw = join(originals!, process.env.IMMICH_RENDER_TEST_RAW ?? join('originals', 'd3200.nef'));
    expect(existsSync(raw), `No camera raw at ${raw}: set IMMICH_RENDER_TEST_RAW or fetch the fixtures`).toBe(true);
    const media = await mkdtemp(join(tmpdir(), 'fotufilm-real-media-'));
    process.env.IMMICH_RENDER_URL = renderUrl;
    process.env.IMMICH_RENDER_ORIGINALS_MAP = `${originals}=/photos`;
    try {
      StorageCore.setMediaLocation(media);
      const { fotufilm, media: thumbnails, ctx } = setup();
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user });
      const { asset } = await ctx.newAsset({
        ownerId: user.id,
        originalPath: raw,
        originalFileName: 'camera.nef',
        type: AssetType.Image,
      });
      await ctx.newExif({ assetId: asset.id, exifImageWidth: 6016, exifImageHeight: 4000 });
      const lookup = new FotufilmRenderRepository();
      const { cameraProfiles } = await lookup.original(raw);
      expect(cameraProfiles, 'immich-render offers no Adobe Standard: is the Camera Raw folder mounted?').toContain(
        'Adobe Standard',
      );

      const previewWith = async (id: string, profile: 'Adobe Standard' | null) => {
        const edit = newEdit({ id, name: 'n' });
        edit.parts.cameraProfile.name = profile;
        edit.parts.light.exposure = 0.3;
        await fotufilm.saveEdit(auth, asset.id, { edit });
        await thumbnails.handleAssetEditThumbnailGeneration({ id: asset.id });
        const state = await ctx.get(FotufilmEditRepository).getState(asset.id);
        expect(state?.renderFailure ?? null).toBeNull();
        expect(state?.profileFallback ?? null).toBeNull();
        const files = await filesOf(ctx, asset.id, true);
        const preview = files.find(({ type }) => type === AssetFileType.Preview)!;
        return sharp(preview.path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      };

      const profiled = await previewWith('adobe-standard', 'Adobe Standard');
      const plain = await previewWith('camera-default', null);

      expect(profiled.info.width).toBe(plain.info.width);
      let difference = 0;
      for (let index = 0; index < profiled.data.length; index++) {
        difference += Math.abs(profiled.data[index] - plain.data[index]);
      }
      // A mean of more than one level per channel: the profile changed the colour, not nothing.
      expect(difference / profiled.data.length).toBeGreaterThan(1);
    } finally {
      delete process.env.IMMICH_RENDER_URL;
      delete process.env.IMMICH_RENDER_ORIGINALS_MAP;
      await rm(media, { recursive: true, force: true });
    }
  }, 900_000);
});
