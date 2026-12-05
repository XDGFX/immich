import { crsDigest, newEdit, parseCrs, type Edit } from '@immich/edit-model';
import { ExifTool } from 'exiftool-vendored';
import { Kysely } from 'kysely';
import { existsSync } from 'node:fs';
import { mkdir, mkdtempDisposable, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { AssetType, JobName, JobStatus } from 'src/enum.js';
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
import { FotufilmCopyService } from 'src/services/fotufilm-copy.service.js';
import {
  RENDERED_COPY_CREATOR_TOOL,
  RENDERED_COPY_QUALITY,
  SETTLE_IDLE_MS,
  SETTLE_MAX_MS,
  renderedCopyPathFor,
} from 'src/services/fotufilm-files.js';
import { FotufilmService } from 'src/services/fotufilm.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

// Immich fork: rendered copies, with immich-render faked behind the render seam, real files in a
// temporary folder, and the clock faked (only `Date`: nothing here sleeps).

let defaultDatabase: Kysely<DB>;
const exiftool = new ExifTool();

const options = (database: Kysely<DB>) => ({
  database,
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

/** The editor's service and the copy writer, on one database and one faked immich-render. */
const setup = () => {
  const editor = newMediumService(FotufilmService, options(defaultDatabase));
  const copies = newMediumService(FotufilmCopyService, options(defaultDatabase));
  const render = copies.ctx.getMock(FotufilmRenderRepository);
  for (const { ctx } of [editor, copies]) {
    ctx.getMock(JobRepository).queue.mockResolvedValue();
    ctx.getMock(JobRepository).queueAll.mockResolvedValue();
  }
  return { editor: editor.sut, copies: copies.sut, ctx: copies.ctx, render };
};

type Setup = ReturnType<typeof setup>;

const MINUTE = 60 * 1000;
const T0 = new Date('2026-12-06T09:00:00Z');
const at = (ms: number) => vi.setSystemTime(new Date(T0.getTime() + ms));

const lookedAt = (exposure: number): Edit => {
  const edit = newEdit({ id: `edit-${exposure}`, name: '6 Dec 2026' });
  edit.parts.light.exposure = exposure;
  return edit;
};

/** What immich-render returns: a 16-bit Display P3 PNG of one flat colour, a different one per edit. */
const RENDERS: Record<string, { r: number; g: number; b: number }> = {
  'edit-0.5': { r: 200, g: 40, b: 30 },
  'edit-1': { r: 30, g: 60, b: 210 },
};
const RENDER_SIZE = { width: 48, height: 64 };
const renderOf = (edit: Edit) =>
  sharp({ create: { ...RENDER_SIZE, channels: 3, background: RENDERS[edit.id] ?? { r: 90, g: 90, b: 90 } } })
    .toColourspace('rgb16')
    .withIccProfile('p3')
    .png()
    .toBuffer();

const fakeRender = (render: Setup['render']) =>
  render.render.mockImplementation(async ({ edit }) => ({ image: await renderOf(edit), profileFallback: null }));

/** A synthetic JPEG original carrying made-up EXIF, IPTC and an XMP packet with Lightroom's crs:. */
const newOriginal = async (ctx: Setup['ctx'], folder: string, name = 'FRAME_0001.JPG') => {
  const { user } = await ctx.newUser();
  const originalPath = join(folder, name);
  await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 10, g: 120, b: 200 } } })
    .jpeg()
    .toFile(originalPath);
  const { asset } = await ctx.newAsset({
    ownerId: user.id,
    originalPath,
    originalFileName: name,
    type: AssetType.Image,
  });
  return { auth: factory.auth({ user }), asset, originalPath };
};

/** The write jobs the settle check queues now for these originals (the database is shared with other tests). */
const settledNow = async ({ copies, ctx }: Setup, ...ids: string[]) => {
  const queueAll = ctx.getMock(JobRepository).queueAll;
  queueAll.mockClear();
  await copies.queueSettledCopies();
  return queueAll.mock.calls.flatMap(([jobs]) => jobs).filter((job) => ids.includes((job.data as { id: string }).id));
};

/** An image's mean red, green and blue on a 0–255 scale, whatever its bit depth. */
const meansOf = async (image: Buffer | string) => {
  const { depth } = await sharp(image).metadata();
  const { channels } = await sharp(image).stats();
  return channels.slice(0, 3).map(({ mean }) => (depth === 'ushort' ? mean / 257 : mean));
};

const expectSamePixels = async (copy: string, edit: Edit) => {
  const found = await meansOf(copy);
  const rendered = await meansOf(await renderOf(edit));
  for (const [index, mean] of found.entries()) {
    expect(Math.abs(mean - rendered[index])).toBeLessThanOrEqual(1);
  }
};

const writeJob = (id: string, reason: 'settled' | 'job' = 'settled') => ({
  name: JobName.FotufilmRenderedCopyWrite,
  data: { id, reason },
});

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

afterAll(async () => {
  await exiftool.end();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the settle rules', () => {
  it('writes the copy once no editor has had the original open for the idle time since the last save', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const state = setup();
    const { editor } = state;
    const { auth, asset } = await newOriginal(state.ctx, folder.path);

    await editor.saveEdit(auth, asset.id, { edit: lookedAt(0.5) });

    at(SETTLE_IDLE_MS - 1);
    await expect(settledNow(state, asset.id)).resolves.toEqual([]);
    at(SETTLE_IDLE_MS);
    await expect(settledNow(state, asset.id)).resolves.toEqual([writeJob(asset.id)]);
  });

  it('waits while an editor has the original open, but no longer than the most a save waits', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const state = setup();
    const { editor, copies } = state;
    const { auth, asset } = await newOriginal(state.ctx, folder.path);
    const session = factory.uuid();

    await copies.markEditorPresent(auth, asset.id, { session });
    await editor.saveEdit(auth, asset.id, { edit: lookedAt(0.5) });
    for (let time = MINUTE; time < SETTLE_MAX_MS; time += MINUTE) {
      at(time);
      await copies.markEditorPresent(auth, asset.id, { session });
      await expect(settledNow(state, asset.id)).resolves.toEqual([]);
    }

    at(SETTLE_MAX_MS);
    await expect(settledNow(state, asset.id)).resolves.toEqual([writeJob(asset.id)]);
  });

  it('counts moving along the filmstrip as keeping every original the session opened', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const state = setup();
    const { editor, copies, ctx } = state;
    const { auth, asset: first } = await newOriginal(ctx, folder.path, 'FRAME_0001.JPG');
    const { asset: next } = await ctx.newAsset({
      ownerId: auth.user.id,
      originalPath: join(folder.path, 'FRAME_0002.JPG'),
      type: AssetType.Image,
    });
    const session = factory.uuid();

    await copies.markEditorPresent(auth, first.id, { session });
    await editor.saveEdit(auth, first.id, { edit: lookedAt(0.5) });
    at(MINUTE);
    await copies.markEditorPresent(auth, next.id, { session });
    // Another editor elsewhere does not hold the first original.
    await copies.markEditorPresent(auth, next.id, { session: factory.uuid() });
    at(SETTLE_IDLE_MS + MINUTE / 2);
    await copies.markEditorPresent(auth, next.id, { session });

    at(SETTLE_IDLE_MS + MINUTE);
    await expect(settledNow(state, first.id, next.id)).resolves.toEqual([]);
    at(2 * SETTLE_IDLE_MS + MINUTE / 2);
    await expect(settledNow(state, first.id, next.id)).resolves.toEqual([writeJob(first.id)]);
  });

  it('counts a sync save as a save', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const state = setup();
    const { editor } = state;
    const { auth, asset } = await newOriginal(state.ctx, folder.path);

    await editor.saveEdit(auth, asset.id, { edit: lookedAt(0.5) });
    at(SETTLE_IDLE_MS - MINUTE);
    await editor.saveSynced(asset.id, lookedAt(1));

    at(SETTLE_IDLE_MS);
    await expect(settledNow(state, asset.id)).resolves.toEqual([]);
    at(2 * SETTLE_IDLE_MS - MINUTE);
    await expect(settledNow(state, asset.id)).resolves.toEqual([writeJob(asset.id)]);
  });

  it('asks for a copy once per save', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const state = setup();
    const { editor, copies, render } = state;
    const { auth, asset } = await newOriginal(state.ctx, folder.path);
    fakeRender(render);

    await editor.saveEdit(auth, asset.id, { edit: lookedAt(0.5) });
    at(SETTLE_IDLE_MS);
    await expect(copies.handleWrite({ id: asset.id, reason: 'settled' })).resolves.toBe(JobStatus.Success);

    at(SETTLE_MAX_MS);
    await expect(settledNow(state, asset.id)).resolves.toEqual([]);
  });
});

/** The quantisation table libjpeg makes from Annex K's for a quality, in the file's zigzag order. */
const ANNEX_K = {
  luma: [
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51,
    87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101,
    72, 92, 95, 98, 112, 100, 103, 99,
  ],
  chroma: [
    17,
    18,
    24,
    47,
    99,
    99,
    99,
    99,
    18,
    21,
    26,
    66,
    99,
    99,
    99,
    99,
    24,
    26,
    56,
    99,
    99,
    99,
    99,
    99,
    47,
    66,
    99,
    99,
    99,
    99,
    99,
    99,
    ...Array.from({ length: 32 }, () => 99),
  ],
};
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47,
  55, 62, 63,
];
const quantisation = (base: number[], quality: number) => {
  const scale = quality < 50 ? 5000 / quality : 200 - quality * 2;
  return ZIGZAG.map((index) => Math.min(255, Math.max(1, Math.floor((base[index] * scale + 50) / 100))));
};

/** The JPEG's 8-bit quantisation tables by table id. */
const quantisationTables = (jpeg: Buffer) => {
  const tables: Record<number, number[]> = {};
  for (let offset = 2; jpeg[offset] === 0xff && jpeg[offset + 1] !== 0xda;) {
    const length = jpeg.readUInt16BE(offset + 2);
    if (jpeg[offset + 1] === 0xdb) {
      for (let table = offset + 4; table < offset + 2 + length; table += 65) {
        tables[jpeg[table] & 0x0f] = [...jpeg.subarray(table + 1, table + 65)];
      }
    }
    offset += 2 + length;
  }
  return tables;
};

/** Display P3's primaries adapted to D50, as an ICC profile's colorant tags hold them. */
const DISPLAY_P3_COLORANTS = {
  RedMatrixColumn: [0.5151, 0.2412, -0.0011],
  GreenMatrixColumn: [0.292, 0.6922, 0.0419],
  BlueMatrixColumn: [0.1571, 0.0666, 0.7841],
};

const tagsOf = async (path: string) =>
  (await exiftool.readRaw(path, { readArgs: ['-G1', '-a', '-n'] })) as unknown as Record<string, unknown>;

describe('the rendered copy', () => {
  it("is the current edit at full size, as a q92 4:4:4 Display P3 JPEG with the original's EXIF and IPTC", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const { editor, copies, ctx, render } = setup();
    const { auth, asset, originalPath } = await newOriginal(ctx, folder.path, 'FRAME_0003.JPG');
    await exiftool.write(
      originalPath,
      {},
      {
        writeArgs: [
          '-overwrite_original',
          '-Make=Testmaker',
          '-Model=Test Body 1',
          '-LensModel=Test Lens 25mm',
          '-DateTimeOriginal=2021:03:04 05:06:07',
          '-GPSLatitude=40.5',
          '-GPSLatitudeRef=S',
          '-GPSLongitude=20.25',
          '-GPSLongitudeRef=W',
          '-Orientation#=6',
          '-ColorSpace#=1',
          '-IPTC:Keywords=made-up keyword',
          '-IPTC:By-line=Nobody',
          '-XMP-crs:Exposure2012=+1.00',
          '-XMP-crs:HasSettings=True',
        ],
      },
    );
    await ctx.newExif({ assetId: asset.id, rating: 4 });
    fakeRender(render);
    const edit = lookedAt(0.5);
    await editor.saveEdit(auth, asset.id, { edit });

    await expect(copies.handleWrite({ id: asset.id, reason: 'settled' })).resolves.toBe(JobStatus.Success);

    expect(render.render).toHaveBeenCalledExactlyOnceWith({ originalPath, edit });
    const copyPath = join(folder.path, 'FRAME_0003.JPG.edit.jpg');
    expect(renderedCopyPathFor(originalPath)).toBe(copyPath);
    await expect(readdir(folder.path)).resolves.toEqual(
      expect.arrayContaining(['FRAME_0003.JPG', 'FRAME_0003.JPG.edit.jpg', 'FRAME_0003.JPG.xmp']),
    );
    await expect(readdir(folder.path)).resolves.toHaveLength(3);

    const jpeg = await readFile(copyPath);
    const { format, width, height, chromaSubsampling } = await sharp(jpeg).metadata();
    expect({ format, width, height, chromaSubsampling }).toEqual({
      format: 'jpeg',
      ...RENDER_SIZE,
      chromaSubsampling: '4:4:4',
    });
    expect(quantisationTables(jpeg)).toEqual({
      0: quantisation(ANNEX_K.luma, RENDERED_COPY_QUALITY),
      1: quantisation(ANNEX_K.chroma, RENDERED_COPY_QUALITY),
    });
    await expectSamePixels(copyPath, edit);

    const tags = await tagsOf(copyPath);
    for (const [tag, expected] of Object.entries(DISPLAY_P3_COLORANTS)) {
      const found = String(tags[`ICC_Profile:${tag}`]).split(' ').map(Number);
      for (const [index, value] of found.entries()) {
        expect(value).toBeCloseTo(expected[index], 2);
      }
    }
    expect(tags).toMatchObject({
      'IFD0:Make': 'Testmaker',
      'IFD0:Model': 'Test Body 1',
      'IFD0:Orientation': 1,
      'ExifIFD:LensModel': 'Test Lens 25mm',
      'ExifIFD:DateTimeOriginal': '2021:03:04 05:06:07',
      'ExifIFD:ExifImageWidth': RENDER_SIZE.width,
      'ExifIFD:ExifImageHeight': RENDER_SIZE.height,
      'ExifIFD:ColorSpace': 65_535,
      'GPS:GPSLatitude': 40.5,
      'GPS:GPSLatitudeRef': 'S',
      'GPS:GPSLongitude': 20.25,
      'IPTC:Keywords': 'made-up keyword',
      'IPTC:By-line': 'Nobody',
      'XMP-xmp:CreatorTool': RENDERED_COPY_CREATOR_TOOL,
      'XMP-xmp:Rating': 4,
    });
    const groups = Object.keys(tags).map((key) => key.split(':', 1)[0]);
    expect(groups.filter((group) => /^XMP-(crs|ff)$/.test(group))).toEqual([]);
  });

  it('is deleted at once by a revert, and not written again for it', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const state = setup();
    const { editor, copies, ctx, render } = state;
    const { auth, asset, originalPath } = await newOriginal(ctx, folder.path);
    fakeRender(render);
    await editor.saveEdit(auth, asset.id, { edit: lookedAt(0.5) });
    await copies.handleWrite({ id: asset.id, reason: 'settled' });
    expect(existsSync(renderedCopyPathFor(originalPath))).toBe(true);

    at(MINUTE);
    await editor.saveEdit(auth, asset.id, { edit: newEdit({ id: 'camera-original', name: '' }) });

    expect(existsSync(renderedCopyPathFor(originalPath))).toBe(false);
    at(SETTLE_MAX_MS + MINUTE);
    await expect(settledNow(state, asset.id)).resolves.toEqual([]);
  });

  it('is replaced by the copy of another edit made current, once that save settles', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const state = setup();
    const { editor, copies, ctx, render } = state;
    const { auth, asset, originalPath } = await newOriginal(ctx, folder.path);
    fakeRender(render);
    await editor.saveEdit(auth, asset.id, { edit: lookedAt(0.5) });
    await copies.handleWrite({ id: asset.id, reason: 'settled' });
    await expectSamePixels(renderedCopyPathFor(originalPath), lookedAt(0.5));

    at(MINUTE);
    await editor.saveEdit(auth, asset.id, { edit: lookedAt(1) });
    at(MINUTE + SETTLE_IDLE_MS);
    await expect(settledNow(state, asset.id)).resolves.toEqual([writeJob(asset.id)]);
    await copies.handleWrite({ id: asset.id, reason: 'settled' });

    await expectSamePixels(renderedCopyPathFor(originalPath), lookedAt(1));
    expect(render.render).toHaveBeenLastCalledWith({ originalPath, edit: lookedAt(1) });
  });

  it('is not written for an original immich-render refuses as too large, and the editor is told why', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const state = setup();
    const { editor, copies, ctx, render } = state;
    const { auth, asset, originalPath } = await newOriginal(ctx, folder.path);
    render.render.mockRejectedValue(new RenderError('original-too-large', 'over 30 megapixels', 422));
    await editor.saveEdit(auth, asset.id, { edit: lookedAt(0.5) });
    at(SETTLE_IDLE_MS);

    await expect(copies.handleWrite({ id: asset.id, reason: 'settled' })).resolves.toBe(JobStatus.Failed);

    expect(existsSync(renderedCopyPathFor(originalPath))).toBe(false);
    await expect(editor.getEdits(auth, asset.id)).resolves.toMatchObject({
      renderedCopyFailure: { code: 'original-too-large' },
    });
    at(SETTLE_MAX_MS);
    await expect(settledNow(state, asset.id)).resolves.toEqual([]);
  });

  it('stays due when immich-render cannot be reached', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const state = setup();
    const { editor, copies, ctx, render } = state;
    const { auth, asset } = await newOriginal(ctx, folder.path);
    render.render.mockRejectedValue(new RenderError('unreachable', 'no answer'));
    await editor.saveEdit(auth, asset.id, { edit: lookedAt(0.5) });
    at(SETTLE_IDLE_MS);

    await expect(copies.handleWrite({ id: asset.id, reason: 'settled' })).resolves.toBe(JobStatus.Failed);

    await expect(settledNow(state, asset.id)).resolves.toEqual([writeJob(asset.id)]);
    await expect(editor.getEdits(auth, asset.id)).resolves.toMatchObject({ renderedCopyFailure: null });
  });
});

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

describe('the hand-started job', () => {
  it("writes copies for a folder's Lightroom edits, and nothing for its unedited originals", async () => {
    await using root = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const { copies, ctx, render } = setup();
    fakeRender(render);
    const shoot = join(root.path, '2016', '12', '16');
    await mkdir(shoot, { recursive: true });
    const { user } = await ctx.newUser();
    const auth = factory.auth({ user });
    const original = async (folder: string, name: string, sidecar?: string) => {
      const originalPath = join(folder, name);
      await writeFile(originalPath, 'not read: immich-render is faked');
      if (sidecar) {
        await writeFile(join(folder, sidecar), lightroomSidecar(name));
      }
      const { asset } = await ctx.newAsset({
        ownerId: user.id,
        originalPath,
        originalFileName: name,
        type: AssetType.Image,
      });
      return { id: asset.id, originalPath };
    };
    const first = await original(shoot, 'FRAME_0101.NEF', 'FRAME_0101.xmp');
    const second = await original(shoot, 'FRAME_0102.NEF', 'FRAME_0102.xmp');
    const unedited = await original(shoot, 'FRAME_0103.NEF');
    const elsewhere = await original(root.path, 'FRAME_0104.NEF', 'FRAME_0104.xmp');

    await copies.startRenderedCopies(auth, { folder: join(root.path, '2016') });
    const [[{ name, data }]] = ctx.getMock(JobRepository).queue.mock.calls as [[{ name: JobName; data: any }]];
    expect(name).toBe(JobName.FotufilmRenderedCopyQueueAll);
    ctx.getMock(JobRepository).queueAll.mockClear();
    await copies.handleQueueAll(data);
    const [[jobs]] = ctx.getMock(JobRepository).queueAll.mock.calls;
    expect(jobs).toEqual([writeJob(first.id, 'job'), writeJob(second.id, 'job'), writeJob(unedited.id, 'job')]);
    for (const job of jobs) {
      await copies.handleWrite(job.data as { id: string; reason: 'job' });
    }

    expect(existsSync(renderedCopyPathFor(first.originalPath))).toBe(true);
    expect(existsSync(renderedCopyPathFor(second.originalPath))).toBe(true);
    expect(existsSync(renderedCopyPathFor(unedited.originalPath))).toBe(false);
    expect(existsSync(renderedCopyPathFor(elsewhere.originalPath))).toBe(false);
    const digest = crsDigest(parseCrs(lightroomSidecar('FRAME_0101.NEF'))!);
    expect(render.render).toHaveBeenCalledWith({
      originalPath: first.originalPath,
      edit: expect.objectContaining({
        importedFrom: digest,
        parts: expect.objectContaining({ light: expect.objectContaining({ exposure: 0.5 }) }),
      }),
    });
    // Nothing was saved: the sidecars still hold only Lightroom's edit.
    await expect(readFile(join(shoot, 'FRAME_0101.xmp'), 'utf8')).resolves.toBe(lightroomSidecar('FRAME_0101.NEF'));
  });

  it('leaves a Lightroom edit without a copy when no job was started and it was never saved', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-copy-'));
    const { copies, ctx, render } = setup();
    fakeRender(render);
    const originalPath = join(folder.path, 'FRAME_0101.NEF');
    await writeFile(originalPath, 'not read: immich-render is faked');
    await writeFile(join(folder.path, 'FRAME_0101.xmp'), lightroomSidecar('FRAME_0101.NEF'));
    const { user } = await ctx.newUser();
    const { asset } = await ctx.newAsset({ ownerId: user.id, originalPath, type: AssetType.Image });

    await copies.handleWrite({ id: asset.id, reason: 'settled' });

    expect(render.render).not.toHaveBeenCalled();
    expect(existsSync(renderedCopyPathFor(originalPath))).toBe(false);
  });
});
