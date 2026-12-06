import { ExifTool } from 'exiftool-vendored';
import { Kysely } from 'kysely';
import { existsSync } from 'node:fs';
import { mkdir, mkdtempDisposable, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { StorageCore } from 'src/cores/storage.core.js';
import { defaults } from 'src/dtos/config.dto.js';
import { AssetFileType, AssetType, JobName, SystemMetadataKey } from 'src/enum.js';
import { AlbumRepository } from 'src/repositories/album.repository.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { MoveRepository } from 'src/repositories/move.repository.js';
import { OcrRepository } from 'src/repositories/ocr.repository.js';
import { StackRepository } from 'src/repositories/stack.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { DB } from 'src/schema/index.js';
import { AssetService } from 'src/services/asset.service.js';
import { RENDERED_COPY_CREATOR_TOOL } from 'src/services/fotufilm-files.js';
import { MetadataService } from 'src/services/metadata.service.js';
import { StorageTemplateService } from 'src/services/storage-template.service.js';
import { StorageService } from 'src/services/storage.service.js';
import { clearConfigCache } from 'src/utils/config.js';
import { newMediumService } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

// Immich fork: an original's sidecar and rendered copy go wherever Immich takes the original. On
// delete they are deleted with it, and the photos share keeps them in its #recycle/.

let defaultDatabase: Kysely<DB>;
const exiftool = new ExifTool();

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

afterAll(async () => {
  await exiftool.end();
});

const write = async (path: string, text: string) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
};

/** A rendered copy as the fork writes it: a JPEG carrying the marker. */
const ourCopy = async (path: string) => {
  await mkdir(dirname(path), { recursive: true });
  await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 9, g: 9, b: 9 } } })
    .jpeg()
    .toFile(path);
  await exiftool.write(
    path,
    {},
    { writeArgs: ['-overwrite_original', `-XMP-xmp:CreatorTool=${RENDERED_COPY_CREATOR_TOOL}`] },
  );
};

const STALE = '0b8f6a4e-3c1d-4f5e-9a2b-7c6d5e4f3a21';
const present = (paths: string[]) => paths.filter((path) => existsSync(path));

const setupDelete = () => {
  const assets = newMediumService(AssetService, {
    database: defaultDatabase,
    real: [AssetRepository, AssetJobRepository, MetadataRepository, StackRepository, StorageRepository, UserRepository],
    mock: [EventRepository, JobRepository, LoggingRepository, OcrRepository],
  });
  assets.ctx.getMock(EventRepository).emit.mockResolvedValue();
  assets.ctx.getMock(JobRepository).queue.mockResolvedValue();
  const storage = newMediumService(StorageService, {
    database: defaultDatabase,
    real: [StorageRepository],
    mock: [LoggingRepository],
  });
  /** Deletes the original as Immich does: the asset, then the files its FileDelete job names. */
  const deleteOriginal = async (id: string) => {
    const queue = assets.ctx.getMock(JobRepository).queue;
    queue.mockClear();
    await assets.sut.handleAssetDeletion({ id, deleteOnDisk: true });
    for (const [job] of queue.mock.calls) {
      if (job.name === JobName.FileDelete) {
        await storage.sut.handleDeleteFiles(job.data);
      }
    }
  };
  return { ctx: assets.ctx, deleteOriginal };
};

describe('deleting an original', () => {
  it("deletes its sidecars, its rendered copy and any stale temporary with it, even when Immich tracks Lightroom's sidecar", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-follow-'));
    const { ctx, deleteOriginal } = setupDelete();
    const { user } = await ctx.newUser();
    const originalPath = join(folder.path, 'P1000001.RW2');
    const files = {
      editorSidecar: join(folder.path, 'P1000001.xmp'),
      immichSidecar: join(folder.path, 'P1000001.RW2.xmp'),
      copy: join(folder.path, 'P1000001.RW2.edit.jpg'),
      stale: join(folder.path, `P1000001.RW2.edit.jpg.${STALE}.tmp`),
    };
    for (const path of [originalPath, files.editorSidecar, files.immichSidecar, files.stale]) {
      await write(path, 'stand-in');
    }
    await ourCopy(files.copy);
    const { asset } = await ctx.newAsset({ ownerId: user.id, originalPath, type: AssetType.Image });
    await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Sidecar, path: files.immichSidecar });

    await deleteOriginal(asset.id);

    expect(present([originalPath, ...Object.values(files)])).toEqual([]);
  });

  it("leaves the raw's stem sidecar when its camera JPEG, which Immich gave that sidecar, is deleted", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-follow-'));
    const { ctx, deleteOriginal } = setupDelete();
    const metadata = newMediumService(MetadataService, {
      database: defaultDatabase,
      real: [AssetRepository, AssetJobRepository, StorageRepository],
      mock: [LoggingRepository],
    });
    const { user } = await ctx.newUser();
    const raw = join(folder.path, 'P1000002.RW2');
    const jpeg = join(folder.path, 'P1000002.JPG');
    const stemSidecar = join(folder.path, 'P1000002.xmp');
    for (const path of [raw, jpeg, stemSidecar]) {
      await write(path, 'stand-in');
    }
    const { asset } = await ctx.newAsset({ ownerId: user.id, originalPath: jpeg, type: AssetType.Image });

    // Immich's own sidecar discovery hands the JPEG the raw's X.xmp (it has no X.JPG.xmp).
    await metadata.sut.handleSidecarCheck({ id: asset.id });
    const files = await ctx.get(AssetRepository).getById(asset.id, { files: true });
    expect(files!.files).toEqual([expect.objectContaining({ type: AssetFileType.Sidecar, path: stemSidecar })]);

    await deleteOriginal(asset.id);

    expect(present([raw, jpeg, stemSidecar])).toEqual([raw, stemSidecar]);
  });

  it("leaves a file of the copy's name that the fork did not write", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-follow-'));
    const { ctx, deleteOriginal } = setupDelete();
    const { user } = await ctx.newUser();
    const originalPath = join(folder.path, 'IMG_0003.JPG');
    const theirs = join(folder.path, 'IMG_0003.JPG.edit.jpg');
    await write(originalPath, 'stand-in');
    await write(theirs, 'not ours');
    const { asset } = await ctx.newAsset({ ownerId: user.id, originalPath, type: AssetType.Image });

    await deleteOriginal(asset.id);

    expect(present([originalPath, theirs])).toEqual([theirs]);
  });
});

const setupMove = async () => {
  const folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-follow-'));
  StorageCore.setMediaLocation(folder.path);
  // StorageCore is one instance per process: this service's repositories must be the ones it uses.
  StorageCore.reset();
  const { sut, ctx } = newMediumService(StorageTemplateService, {
    database: defaultDatabase,
    real: [
      AlbumRepository,
      AssetJobRepository,
      AssetRepository,
      ConfigRepository,
      CryptoRepository,
      DatabaseRepository,
      FotufilmEditRepository,
      MetadataRepository,
      MoveRepository,
      StorageRepository,
      SystemMetadataRepository,
      UserRepository,
    ],
    mock: [EventRepository, JobRepository, LoggingRepository],
  });
  const config = { ...defaults, storageTemplate: { ...defaults.storageTemplate, enabled: true } };
  await ctx.get(SystemMetadataRepository).set(SystemMetadataKey.SystemConfig, { storageTemplate: { enabled: true } });
  clearConfigCache();
  sut.onConfigInit({ newConfig: config });
  const { user } = await ctx.newUser();
  const upload = join(folder.path, 'upload', user.id);
  /** Where the default template puts an original taken on 16 Dec 2016. */
  const destination = join(folder.path, 'library', user.id, '2016', '2016-12-16');
  const newOriginal = async (name: string, { sidecar }: { sidecar?: string } = {}) => {
    const originalPath = join(upload, name);
    await write(originalPath, 'raw stand-in');
    const { asset } = await ctx.newAsset({
      ownerId: user.id,
      originalPath,
      originalFileName: name,
      type: AssetType.Image,
      fileCreatedAt: new Date('2016-12-16T10:00:00Z'),
      localDateTime: new Date('2016-12-16T10:00:00Z'),
    });
    await ctx.newExif({ assetId: asset.id, fileSizeInByte: 'raw stand-in'.length });
    if (sidecar) {
      await write(join(upload, sidecar), 'sidecar stand-in');
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Sidecar, path: join(upload, sidecar) });
    }
    return { asset, originalPath };
  };
  const storage = ctx.get(StorageRepository);
  const realRename = storage.rename.bind(storage);
  /** Makes renames of the given files fail with `code`, as a full disk or another file system would. */
  const failRename = (code: string, ...files: string[]) =>
    vi
      .spyOn(storage, 'rename')
      .mockImplementation((from, to) =>
        files.includes(from) ? Promise.reject(Object.assign(new Error(code), { code })) : realRename(from, to),
      );
  const followFailure = async (id: string) => {
    const state = await ctx.get(FotufilmEditRepository).getState(id);
    return state?.followFailure;
  };
  return { folder, sut, ctx, upload, destination, newOriginal, failRename, followFailure };
};

describe('moving an original', () => {
  it('takes its sidecar and rendered copy along, keeping the names the editor looks for, and drops stale temporaries', async () => {
    const { folder, sut, ctx, upload, destination, newOriginal, followFailure } = await setupMove();
    await using _ = folder;
    const { asset, originalPath } = await newOriginal('P1000001.RW2', { sidecar: 'P1000001.xmp' });
    await ourCopy(join(upload, 'P1000001.RW2.edit.jpg'));
    await write(join(upload, `P1000001.RW2.edit.jpg.${STALE}.tmp`), 'half a JPEG');

    await sut.handleMigrationSingle({ id: asset.id });

    const moved = await ctx.get(AssetRepository).getById(asset.id, { files: true });
    expect(moved!.originalPath).toBe(join(destination, 'P1000001.rw2'));
    const sidecar = join(destination, 'P1000001.xmp');
    expect(moved!.files).toEqual([expect.objectContaining({ type: AssetFileType.Sidecar, path: sidecar })]);
    await expect(readFile(sidecar, 'utf8')).resolves.toBe('sidecar stand-in');
    expect(present([join(destination, 'P1000001.rw2.edit.jpg')])).toHaveLength(1);
    await expect(readdir(upload)).resolves.toEqual([]);
    expect(originalPath).not.toBe(moved!.originalPath);
    await expect(followFailure(asset.id)).resolves.toBeNull();
  });

  it('never moves a follower over a file already at its destination, and records what stayed', async () => {
    const { folder, sut, upload, destination, newOriginal, followFailure } = await setupMove();
    await using _ = folder;
    // Another raw of the same stem already moved there, with its own X.xmp.
    await write(join(destination, 'P1000001.xmp'), "the other raw's edits");
    const { asset } = await newOriginal('P1000001.RW2', { sidecar: 'P1000001.xmp' });

    await sut.handleMigrationSingle({ id: asset.id });

    await expect(readFile(join(destination, 'P1000001.xmp'), 'utf8')).resolves.toBe("the other raw's edits");
    await expect(readFile(join(upload, 'P1000001.xmp'), 'utf8')).resolves.toBe('sidecar stand-in');
    await expect(followFailure(asset.id)).resolves.toEqual({
      problems: [{ file: join(upload, 'P1000001.xmp'), reason: expect.stringContaining('already there') }],
    });
  });

  it('copies a follower across file systems when it cannot be renamed', async () => {
    const { folder, sut, upload, destination, newOriginal, failRename } = await setupMove();
    await using _ = folder;
    const { asset } = await newOriginal('P1000001.RW2', { sidecar: 'P1000001.xmp' });
    await ourCopy(join(upload, 'P1000001.RW2.edit.jpg'));
    failRename('EXDEV', join(upload, 'P1000001.xmp'), join(upload, 'P1000001.RW2.edit.jpg'));

    await sut.handleMigrationSingle({ id: asset.id });

    await expect(readFile(join(destination, 'P1000001.xmp'), 'utf8')).resolves.toBe('sidecar stand-in');
    expect(present([join(destination, 'P1000001.rw2.edit.jpg')])).toHaveLength(1);
    await expect(readdir(upload)).resolves.toEqual([]);
  });

  it('records a follower that fails to move, and still moves the rest', async () => {
    const { folder, sut, upload, destination, newOriginal, failRename, followFailure } = await setupMove();
    await using _ = folder;
    const { asset } = await newOriginal('P1000001.RW2', { sidecar: 'P1000001.xmp' });
    const copy = join(upload, 'P1000001.RW2.edit.jpg');
    await ourCopy(copy);
    failRename('EACCES', copy);

    await sut.handleMigrationSingle({ id: asset.id });

    await expect(readFile(join(destination, 'P1000001.xmp'), 'utf8')).resolves.toBe('sidecar stand-in');
    expect(present([copy])).toEqual([copy]);
    await expect(followFailure(asset.id)).resolves.toEqual({
      problems: [{ file: copy, reason: expect.stringContaining('EACCES') }],
    });
  });

  it('leaves the followers where they are when the original itself could not be moved', async () => {
    const { folder, sut, upload, newOriginal, failRename } = await setupMove();
    await using _ = folder;
    const { originalPath, asset } = await newOriginal('P1000001.RW2', { sidecar: 'P1000001.xmp' });
    await ourCopy(join(upload, 'P1000001.RW2.edit.jpg'));
    failRename('EACCES', originalPath);

    await sut.handleMigrationSingle({ id: asset.id });

    await expect(readdir(upload)).resolves.toEqual(['P1000001.RW2', 'P1000001.RW2.edit.jpg', 'P1000001.xmp']);
  });

  it("leaves the raw's stem sidecar when its camera JPEG moves", async () => {
    const { folder, sut, upload, newOriginal } = await setupMove();
    await using _ = folder;
    await write(join(upload, 'P1000002.RW2'), 'the raw stays');
    const { asset } = await newOriginal('P1000002.JPG', { sidecar: 'P1000002.xmp' });

    await sut.handleMigrationSingle({ id: asset.id });

    await expect(readdir(upload)).resolves.toEqual(['P1000002.RW2', 'P1000002.xmp']);
  });
});
