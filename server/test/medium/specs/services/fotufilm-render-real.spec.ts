import { newEdit, newMask, type Edit } from '@immich/edit-model';
import { Kysely } from 'kysely';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { StorageCore } from 'src/cores/storage.core.js';
import { AssetFileType, AssetType, JobStatus } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetEditRepository } from 'src/repositories/asset-edit.repository.js';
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
import { FotufilmCopyService } from 'src/services/fotufilm-copy.service.js';
import { renderedCopyPathFor } from 'src/services/fotufilm-files.js';
import { FotufilmService } from 'src/services/fotufilm.service.js';
import { MediaService } from 'src/services/media.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

// Immich fork: a save in the app producing Immich's edited files through the real immich-render
// container, with nothing faked behind the render seam. Opt-in, since it needs the container: see
// AGENTS.md "Opt-in checks". IMMICH_RENDER_TEST_URL is the container's address and
// IMMICH_RENDER_TEST_ORIGINALS the host folder it mounts at /photos. Every original is synthetic but
// the last, a camera raw from the fixtures directory, which is read and never written. Beside a
// plain save it renders what only the container can show to be right: a crop, a lens correction, a
// mask, and a Lightroom edit of a turned original placed by the orientation the decode applied.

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

/**
A Lightroom sidecar of a photograph Lightroom shows a quarter turn clockwise, cropped there. The
corners are the sensor's: (0.1, 0.2) and (0.5, 0.6), which the turn puts at (0.8, 0.1) and (0.4, 0.5).
*/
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

  it('renders a crop, a lens correction and a mask into the edited files', async () => {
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
      const auth = factory.auth({ user });
      const { asset } = await ctx.newAsset({
        ownerId: user.id,
        originalPath,
        originalFileName: 'synthetic.jpg',
        type: AssetType.Image,
      });
      await ctx.newExif({ assetId: asset.id, exifImageWidth: 1200, exifImageHeight: 800 });

      /** The edited preview of the photograph's middle half, cropped, with whatever `change` adds. */
      const previewWith = async (id: string, change: (edit: Edit) => void) => {
        const edit = newEdit({ id, name: 'n' });
        Object.assign(edit.parts.crop, { left: 0.25, right: 0.75 });
        change(edit);
        await fotufilm.saveEdit(auth, asset.id, { edit });
        await thumbnails.handleAssetEditThumbnailGeneration({ id: asset.id });
        const state = await ctx.get(FotufilmEditRepository).getState(asset.id);
        expect(state).toMatchObject({ renderFailure: null, lensFallback: null });
        const files = await filesOf(ctx, asset.id, true);
        const preview = files.find(({ type }) => type === AssetFileType.Preview)!;
        return sharp(preview.path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      };
      type Rendered = Awaited<ReturnType<typeof previewWith>>;
      /** The mean level of a part of a render, given as fractions of it. */
      const meanIn = ({ data, info }: Rendered, left: number, top: number, right: number, bottom: number) => {
        let sum = 0;
        let count = 0;
        for (let y = Math.floor(top * info.height); y < Math.ceil(bottom * info.height); y++) {
          for (let x = Math.floor(left * info.width); x < Math.ceil(right * info.width); x++) {
            const at = (y * info.width + x) * info.channels;
            sum += data[at] + data[at + 1] + data[at + 2];
            count += 3;
          }
        }
        return sum / count;
      };

      const cropped = await previewWith('cropped', () => {});
      // Half of 1200 by all of 800: the frame is three by four, and Immich's record follows it.
      expect(cropped.info.width / cropped.info.height).toBeCloseTo(600 / 800, 2);
      await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({ width: 600, height: 800 });

      // Lightroom's manual distortion needs no profile: the frame keeps its size, and the picture moves.
      const distorted = await previewWith('distorted', (edit) => (edit.parts.lens.manualDistortion = 50));
      expect([distorted.info.width, distorted.info.height]).toEqual([cropped.info.width, cropped.info.height]);
      // The same request renders the same bytes, so any change is the correction's. On this picture it
      // is small on average (the ramp is flat along most of what distortion moves) but large where it
      // shifts the edge between two colour patches.
      let moved = 0;
      let most = 0;
      for (let index = 0; index < cropped.data.length; index++) {
        const change = Math.abs(cropped.data[index] - distorted.data[index]);
        moved += change;
        most = Math.max(most, change);
      }
      expect(moved / cropped.data.length).toBeGreaterThan(0.1);
      expect(most).toBeGreaterThanOrEqual(10);

      // Two stops up inside a circle on the grey ramp, placed in the photograph, not the frame: its
      // centre is the frame's own at a quarter of the height. The colour patches below are left alone.
      const masked = await previewWith('masked', (edit) => {
        edit.parts.masks = [
          {
            ...newMask({ id: 'm1', name: 'Lift' }),
            adj: { exposure: 2 },
            comps: [
              {
                id: 'c1',
                op: 'add',
                invert: false,
                kind: 'radial',
                c: { x: 0.5, y: 0.25 },
                rx: 0.08,
                ry: 0.18,
                angle: 0,
                feather: 20,
              },
            ],
          },
        ];
      });
      const inside = [0.45, 0.2, 0.55, 0.3] as const;
      const outside = [0.02, 0.6, 0.2, 0.95] as const;
      expect(meanIn(masked, ...inside)).toBeGreaterThan(meanIn(cropped, ...inside) + 20);
      expect(Math.abs(meanIn(masked, ...outside) - meanIn(cropped, ...outside))).toBeLessThan(2);
    } finally {
      delete process.env.IMMICH_RENDER_URL;
      delete process.env.IMMICH_RENDER_ORIGINALS_MAP;
      await rm(folder, { recursive: true, force: true });
      await rm(media, { recursive: true, force: true });
    }
  }, 900_000);

  it("writes a Lightroom edit's rendered copy turned as Lightroom shows it, whether the camera or Lightroom turned the photograph", async () => {
    const folder = join(originals!, `fotufilm-real-${Date.now()}`);
    await mkdir(folder);
    process.env.IMMICH_RENDER_URL = renderUrl;
    process.env.IMMICH_RENDER_ORIGINALS_MAP = `${originals}=/photos`;
    try {
      const copies = newMediumService(FotufilmCopyService, {
        database: defaultDatabase,
        real: [
          AccessRepository,
          AssetRepository,
          AssetEditRepository,
          FotufilmEditRepository,
          FotufilmRenderRepository,
          MetadataRepository,
          StorageRepository,
        ],
        mock: [EventRepository, JobRepository, LoggingRepository],
      });
      copies.ctx.getMock(JobRepository).queue.mockResolvedValue();
      copies.ctx.getMock(JobRepository).queueAll.mockResolvedValue();
      const { user } = await copies.ctx.newUser();
      const lookup = new FotufilmRenderRepository();

      /** A JPEG whose own orientation is `orientation`, with Lightroom's sidecar beside it, and its rendered copy. */
      const copyOf = async (name: string, orientation: number) => {
        const originalPath = join(folder, `${name}.jpg`);
        await sharp(await syntheticJpeg())
          .withMetadata({ orientation })
          .toFile(originalPath);
        await writeFile(join(folder, `${name}.xmp`), turnedInLightroom(`${name}.jpg`));
        const { asset } = await copies.ctx.newAsset({
          ownerId: user.id,
          originalPath,
          originalFileName: `${name}.jpg`,
          type: AssetType.Image,
        });
        // Immich stores Lightroom's orientation for both: the sidecar's tag overrides the file's.
        await copies.ctx.newExif({ assetId: asset.id, orientation: '6' });
        const described = await lookup.original(originalPath);
        await expect(copies.sut.handleWrite({ id: asset.id, reason: 'job' })).resolves.toBe(JobStatus.Success);
        const copy = await sharp(renderedCopyPathFor(originalPath))
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        return { described, copy };
      };

      // immich-render says what its decode did with each file's own tag.
      const lightroomTurned = await copyOf('turned-in-lightroom', 1);
      expect(lightroomTurned.described).toMatchObject({ orientation: 1, width: 1200, height: 800 });
      const cameraTurned = await copyOf('turned-by-camera', 6);
      expect(cameraTurned.described).toMatchObject({ orientation: 6, width: 800, height: 1200 });

      // Either way the copy is the same part of the same upright photograph: 0.4 of each edge of 800 × 1200.
      for (const { copy } of [lightroomTurned, cameraTurned]) {
        expect([copy.info.width, copy.info.height]).toEqual([320, 480]);
      }
      let difference = 0;
      for (let index = 0; index < cameraTurned.copy.data.length; index++) {
        difference += Math.abs(cameraTurned.copy.data[index] - lightroomTurned.copy.data[index]);
      }
      expect(difference / cameraTurned.copy.data.length).toBeLessThan(3);
    } finally {
      delete process.env.IMMICH_RENDER_URL;
      delete process.env.IMMICH_RENDER_ORIGINALS_MAP;
      await rm(folder, { recursive: true, force: true });
    }
  }, 900_000);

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
