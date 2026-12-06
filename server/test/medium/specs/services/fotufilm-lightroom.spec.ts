import { crsDigest, newEdit, parseCrs, readSidecar, type Edit } from '@immich/edit-model';
import { BadRequestException } from '@nestjs/common';
import { ExifTool } from 'exiftool-vendored';
import { Kysely } from 'kysely';
import { copyFile, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { AssetType } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetEditRepository } from 'src/repositories/asset-edit.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import { FotufilmRenderRepository, RenderError } from 'src/repositories/fotufilm-render.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { DB } from 'src/schema/index.js';
import { FotufilmProfileUnavailableException, FotufilmService } from 'src/services/fotufilm.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

// Immich fork: finding an original's Lightroom edits in real files. The crs: blocks are the edit
// model's invented fixtures (packages/edit-model/src/fixtures/lightroom); the images are synthetic.

let defaultDatabase: Kysely<DB>;
const exiftool = new ExifTool();

const FIXTURES = join(process.cwd(), '..', 'packages', 'edit-model', 'src', 'fixtures', 'lightroom');
const fixture = (name: string) => readFile(join(FIXTURES, `${name}.xmp`), 'utf8');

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

type Ctx = ReturnType<typeof setup>['ctx'];

/** An original in the folder; a test that needs real image bytes writes them over it. */
const newOriginal = async (ctx: Ctx, folder: string, name: string) => {
  const { user } = await ctx.newUser();
  const originalPath = join(folder, name);
  await writeFile(originalPath, 'a placeholder the tests never decode');
  const { asset } = await ctx.newAsset({
    ownerId: user.id,
    originalPath,
    originalFileName: name,
    type: AssetType.Image,
  });
  return { auth: factory.auth({ user }), asset, originalPath };
};

/** A synthetic image with a scrubbed crs: packet written into its own XMP. */
const withEmbeddedEdit = async (path: string, format: 'jpeg' | 'tiff', packet: string) => {
  await sharp({ create: { width: 48, height: 32, channels: 3, background: { r: 90, g: 120, b: 150 } } })
    .toFormat(format)
    .toFile(path);
  const packetPath = `${path}.packet.xmp`;
  await writeFile(packetPath, packet);
  await exiftool.write(path, {}, { writeArgs: [`-xmp<=${packetPath}`, '-overwrite_original'] });
};

const sources = async (sut: FotufilmService, asset: { id: string; originalPath: string }) => {
  const found = await sut.lightroomSources(asset);
  return found.map(({ source, kind }) => ({ source, kind }));
};

/** An edit imported from a Lightroom sidecar's crs:, then changed. */
const imported = (sidecar: string): Edit => {
  const edit = newEdit({ id: 'imported', name: '5 Dec 2026' });
  edit.importedFrom = crsDigest(parseCrs(sidecar)!);
  edit.parts.light.highlights = -20;
  return edit;
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

afterAll(async () => {
  await exiftool.end();
});

describe('finding Lightroom edits', () => {
  it("finds a virtual copy's X-2.xmp beside X.NEF, whose crs:RawFileName names a file that is not there", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const { asset } = await newOriginal(ctx, folder.path, 'FRAME_0042.NEF');
    await writeFile(join(folder.path, 'FRAME_0042-2.xmp'), await fixture('renamed-copy-2'));

    await expect(sources(sut, asset)).resolves.toEqual([{ source: 'FRAME_0042-2.xmp', kind: 'sidecar' }]);
  });

  it('finds IMG_N.xmp beside IMG_N-2.CR2, and gives it to no other original', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const renamed = await newOriginal(ctx, folder.path, 'FRAME_0077-2.CR2');
    const neighbour = await newOriginal(ctx, folder.path, 'FRAME_0078.CR2');
    await writeFile(join(folder.path, 'FRAME_0077.xmp'), await fixture('raw-file-name-mismatch'));

    await expect(sources(sut, renamed.asset)).resolves.toEqual([{ source: 'FRAME_0077.xmp', kind: 'sidecar' }]);
    await expect(sources(sut, neighbour.asset)).resolves.toEqual([]);
  });

  it('leaves X-2.xmp to X-2.NEF when that original is there too', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const first = await newOriginal(ctx, folder.path, 'FRAME_0042.NEF');
    const copy = await newOriginal(ctx, folder.path, 'FRAME_0042-2.NEF');
    await writeFile(join(folder.path, 'FRAME_0042-2.xmp'), await fixture('renamed-copy-2'));

    await expect(sources(sut, first.asset)).resolves.toEqual([]);
    await expect(sources(sut, copy.asset)).resolves.toEqual([{ source: 'FRAME_0042-2.xmp', kind: 'sidecar' }]);
  });

  it('gives two Lightroom edits for two sidecars, and none for a stem sidecar without settings', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'FRAME_0102.NEF');
    await writeFile(join(folder.path, 'FRAME_0102.xmp'), await fixture('vsco-tri-x'));
    // A virtual copy's sidecar: Lightroom names the copy's own file, which does not exist.
    const acr = await fixture('acr-4-4');
    const copy = acr.replace('FRAME_0103.NEF', 'FRAME_0102-2.NEF');
    await writeFile(join(folder.path, 'FRAME_0102-2.xmp'), copy);
    await writeFile(join(folder.path, 'FRAME_0102-3.xmp'), await fixture('no-settings'));

    const { lightroom } = await sut.getEdits(auth, asset.id);

    expect(lightroom.map(({ source }) => source)).toEqual(['FRAME_0102-2.xmp', 'FRAME_0102.xmp']);
    expect(lightroom[0].digest).toBe(crsDigest(parseCrs(await fixture('acr-4-4'))!));
    expect(lightroom[1].settings.values.CameraProfile).toBe('TRI-X⁺¹ - N');
  });

  it.each([
    ['IMG_0001.JPG', 'jpeg'],
    ['IMG_0001.TIF', 'tiff'],
  ] as const)('reads an edit embedded in %s', async (name, format) => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const { asset, originalPath } = await newOriginal(ctx, folder.path, name);
    await withEmbeddedEdit(originalPath, format, await fixture('adobe-color-look'));

    const found = await sut.lightroomSources(asset);

    expect(found.map(({ source, kind }) => ({ source, kind }))).toEqual([{ source: name, kind: 'embedded' }]);
    expect(found[0].settings.values.Highlights2012).toBe('-50');
  });

  it('reads an edit embedded in a DNG', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const tiff = join(folder.path, 'source.tif');
    await withEmbeddedEdit(tiff, 'tiff', await fixture('custom-white-balance'));
    const { asset, originalPath } = await newOriginal(ctx, folder.path, 'PXL_0001.dng');
    await copyFile(tiff, originalPath);

    await expect(sources(sut, asset)).resolves.toEqual([{ source: 'PXL_0001.dng', kind: 'embedded' }]);
  });

  it('never reads a PSD, nor a file whose settings are marked AlreadyApplied', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const applied = await newOriginal(ctx, folder.path, 'IMG_0002.JPG');
    const look = await fixture('adobe-color-look');
    const applying = look.replace('crs:AlreadyApplied="False"', 'crs:AlreadyApplied="True"');
    await withEmbeddedEdit(applied.originalPath, 'jpeg', applying);
    const tiff = join(folder.path, 'layers.tif');
    await withEmbeddedEdit(tiff, 'tiff', await fixture('adobe-color-look'));
    const psd = await newOriginal(ctx, folder.path, 'IMG_0003.psd');
    await copyFile(tiff, psd.originalPath);
    const extract = vi.spyOn(ctx.get(MetadataRepository), 'readXmpPacket');

    await expect(sources(sut, applied.asset)).resolves.toEqual([]);
    await expect(sources(sut, psd.asset)).resolves.toEqual([]);
    expect(extract.mock.calls.map(([path]) => path)).toEqual([applied.originalPath]);
  });
});

describe('saving over a Lightroom edit', () => {
  it('writes the stem-named sidecar and leaves the other sidecar and an embedded original untouched', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const raw = await newOriginal(ctx, folder.path, 'FRAME_0042.NEF');
    const copy = await fixture('renamed-copy-2');
    await writeFile(join(folder.path, 'FRAME_0042-2.xmp'), copy);
    const jpeg = await newOriginal(ctx, folder.path, 'IMG_0001.JPG');
    await withEmbeddedEdit(jpeg.originalPath, 'jpeg', await fixture('adobe-color-look'));
    const jpegBytes = await readFile(jpeg.originalPath);

    await sut.saveEdit(raw.auth, raw.asset.id, { edit: imported(copy) });
    await sut.saveEdit(jpeg.auth, jpeg.asset.id, { edit: imported(await fixture('adobe-color-look')) });

    expect(readSidecar(await readFile(join(folder.path, 'FRAME_0042.xmp'), 'utf8'))).toMatchObject({ kind: 'edits' });
    await expect(readFile(join(folder.path, 'FRAME_0042-2.xmp'), 'utf8')).resolves.toBe(copy);
    expect(readSidecar(await readFile(`${jpeg.originalPath}.xmp`, 'utf8'))).toMatchObject({ kind: 'edits' });
    const jpegAfter = await readFile(jpeg.originalPath);
    expect(jpegAfter.equals(jpegBytes)).toBe(true);
  });

  it("keeps Lightroom's crs: when it writes our edits into the same sidecar", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'FRAME_0102.NEF');
    const lightroom = await fixture('vsco-tri-x');
    await writeFile(join(folder.path, 'FRAME_0102.xmp'), lightroom);

    await sut.saveEdit(auth, asset.id, { edit: imported(lightroom) });

    const written = await readFile(join(folder.path, 'FRAME_0102.xmp'), 'utf8');
    expect(crsDigest(parseCrs(written)!)).toBe(crsDigest(parseCrs(lightroom)!));
    const { lightroom: found } = await sut.getEdits(auth, asset.id);
    expect(found).toMatchObject([{ source: 'FRAME_0102.xmp', changed: false }]);
  });
});

describe('the "new" mark', () => {
  it('appears when Lightroom changes an imported edit, and its clearing lives only in the database', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'FRAME_0042.NEF');
    const sidecarPath = join(folder.path, 'FRAME_0042-2.xmp');
    const before = await fixture('renamed-copy-2');
    await writeFile(sidecarPath, before);
    const edit = newEdit({ id: 'imported', name: '5 Dec 2026' });
    edit.importedFrom = crsDigest(parseCrs(before)!);
    await sut.saveEdit(auth, asset.id, { edit });
    await expect(sut.getEdits(auth, asset.id)).resolves.toMatchObject({ lightroom: [{ changed: false }] });

    const after = before.replace(/crs:Highlights2012="[^"]*"/, 'crs:Highlights2012="-12"');
    expect(after).not.toBe(before);
    await writeFile(sidecarPath, after);
    await expect(sut.getEdits(auth, asset.id)).resolves.toMatchObject({ lightroom: [{ changed: true }] });
    const stem = await readFile(join(folder.path, 'FRAME_0042.xmp'), 'utf8');

    await expect(sut.acknowledgeLightroom(auth, asset.id, { source: 'FRAME_0042-2.xmp' })).resolves.toMatchObject({
      lightroom: [{ source: 'FRAME_0042-2.xmp', changed: false }],
    });

    await expect(readFile(sidecarPath, 'utf8')).resolves.toBe(after);
    await expect(readFile(join(folder.path, 'FRAME_0042.xmp'), 'utf8')).resolves.toBe(stem);
    await expect(ctx.get(FotufilmEditRepository).getState(asset.id)).resolves.toMatchObject({
      lightroomSeen: { 'FRAME_0042-2.xmp': crsDigest(parseCrs(after)!) },
    });
  });

  it('stays when an earlier import is saved again after Lightroom changed: only picking the Lightroom edit clears it', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'FRAME_0042.NEF');
    const sidecarPath = join(folder.path, 'FRAME_0042-2.xmp');
    const before = await fixture('renamed-copy-2');
    await writeFile(sidecarPath, before);
    const first = newEdit({ id: 'imported', name: '5 Dec 2026' });
    first.importedFrom = crsDigest(parseCrs(before)!);
    await sut.saveEdit(auth, asset.id, { edit: first });
    await writeFile(sidecarPath, before.replace(/crs:Highlights2012="[^"]*"/, 'crs:Highlights2012="-12"'));

    // Cal nudges the earlier import and saves it, without picking the Lightroom edit.
    const nudged = {
      ...first,
      id: 'nudged',
      parts: { ...first.parts, light: { ...first.parts.light, exposure: 0.3 } },
    };
    await expect(sut.saveEdit(auth, asset.id, { edit: nudged })).resolves.toMatchObject({
      lightroom: [{ source: 'FRAME_0042-2.xmp', changed: true }],
    });
  });

  it('falls back to the digests the sidecar stores when the database has forgotten what was seen', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'FRAME_0102.NEF');
    const sidecarPath = join(folder.path, 'FRAME_0102.xmp');
    const before = await fixture('vsco-tri-x');
    await writeFile(sidecarPath, before);
    const edit = newEdit({ id: 'imported', name: '5 Dec 2026' });
    edit.importedFrom = crsDigest(parseCrs(before)!);
    await sut.saveEdit(auth, asset.id, { edit });
    await ctx.database.updateTable('fotufilm_original').set({ lightroomSeen: null }).execute();

    const written = await readFile(sidecarPath, 'utf8');
    await writeFile(sidecarPath, written.replace('crs:Highlights2012="-25"', 'crs:Highlights2012="-35"'));

    await expect(sut.getEdits(auth, asset.id)).resolves.toMatchObject({ lightroom: [{ changed: true }] });
  });
});

describe('renaming', () => {
  it('renames an edit in its sidecar and keeps the current one current', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000001.RW2');
    await sut.saveEdit(auth, asset.id, { edit: newEdit({ id: 'a', name: '4 Dec 2026' }) });
    await sut.saveEdit(auth, asset.id, { edit: newEdit({ id: 'b', name: '5 Dec 2026' }) });

    await sut.renameEdit(auth, asset.id, 'a', { name: 'Warm print' });

    expect(readSidecar(await readFile(join(folder.path, 'P1000001.xmp'), 'utf8'))).toMatchObject({
      edits: [
        { id: 'a', name: 'Warm print' },
        { id: 'b', name: '5 Dec 2026' },
      ],
      currentId: 'b',
    });
  });
});

describe('camera profiles', () => {
  it('serves a profile to a user with access to the asset, and refuses one without', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const owner = await newOriginal(ctx, folder.path, 'FRAME_0001.NEF');
    const { user: stranger } = await ctx.newUser();
    const blob = Buffer.from('an opaque profile blob');
    ctx.getMock(FotufilmRenderRepository).profile.mockResolvedValue(blob);

    await expect(sut.getCameraProfile(owner.auth, owner.asset.id, 'Adobe Standard')).resolves.toEqual(blob);
    expect(ctx.getMock(FotufilmRenderRepository).profile).toHaveBeenCalledExactlyOnceWith(
      owner.originalPath,
      'Adobe Standard',
    );

    await expect(
      sut.getCameraProfile(factory.auth({ user: stranger }), owner.asset.id, 'Adobe Standard'),
    ).rejects.toThrow();
    await expect(sut.getOriginal(factory.auth({ user: stranger }), owner.asset.id)).rejects.toThrow();
    expect(ctx.getMock(FotufilmRenderRepository).profile).toHaveBeenCalledTimes(1);
    expect(ctx.getMock(FotufilmRenderRepository).original).not.toHaveBeenCalled();
  });

  it("serves only Adobe's two profiles the editor uses, and lists only those", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'FRAME_0001.NEF');
    const render = ctx.getMock(FotufilmRenderRepository);
    render.original.mockResolvedValue({
      width: 30,
      height: 20,
      orientation: 6,
      asShotWhite: null,
      cameraModel: null,
      cameraProfiles: ['Adobe Standard', 'Adobe Vivid', '../../etc/passwd'],
      lens: null,
    });

    await expect(sut.getCameraProfile(auth, asset.id, 'Adobe Vivid')).rejects.toBeInstanceOf(BadRequestException);
    expect(render.profile).not.toHaveBeenCalled();
    // With them, the photograph's size and the orientation immich-render's decode applied.
    await expect(sut.getOriginal(auth, asset.id)).resolves.toMatchObject({
      cameraProfiles: ['Adobe Standard'],
      width: 30,
      height: 20,
      orientation: 6,
    });
  });

  it('answers profile-unavailable when immich-render has no profile for the original', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'FRAME_0001.NEF');
    ctx
      .getMock(FotufilmRenderRepository)
      .profile.mockRejectedValue(new RenderError('profile-unavailable', 'No profiles folder', 404));

    await expect(sut.getCameraProfile(auth, asset.id, 'Adobe Standard')).rejects.toBeInstanceOf(
      FotufilmProfileUnavailableException,
    );
  });

  it('lists no profiles and says why when immich-render cannot be reached', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lr-'));
    const { sut, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'FRAME_0001.NEF');
    ctx
      .getMock(FotufilmRenderRepository)
      .original.mockRejectedValue(new RenderError('unreachable', 'no answer from http://immich-render:3010'));

    await expect(sut.getOriginal(auth, asset.id)).resolves.toEqual({
      width: null,
      height: null,
      orientation: null,
      asShotWhite: null,
      cameraProfiles: [],
      lens: null,
      problem: { code: 'unreachable', message: 'no answer from http://immich-render:3010' },
    });
  });
});
