import { Kysely } from 'kysely';
import { existsSync } from 'node:fs';
import { mkdir, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MoveRepository } from 'src/repositories/move.repository.js';
import { OcrRepository } from 'src/repositories/ocr.repository.js';
import { StackRepository } from 'src/repositories/stack.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { DB } from 'src/schema/index.js';
import { AssetService } from 'src/services/asset.service.js';
import { StorageTemplateService } from 'src/services/storage-template.service.js';
import { clearConfigCache } from 'src/utils/config.js';
import { newMediumService } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

// Immich fork: an original's sidecar and rendered copy go wherever Immich takes the original. On
// delete they are deleted with it, and the photos share keeps all three in its #recycle/.

let defaultDatabase: Kysely<DB>;

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

const write = async (path: string, text: string) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
};

describe('deleting an original', () => {
  it("deletes its sidecar and rendered copy with it, even when Immich tracks Lightroom's sidecar", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-follow-'));
    const { sut, ctx } = newMediumService(AssetService, {
      database: defaultDatabase,
      real: [AssetRepository, AssetJobRepository, StackRepository, StorageRepository, UserRepository],
      mock: [EventRepository, JobRepository, LoggingRepository, OcrRepository],
    });
    ctx.getMock(EventRepository).emit.mockResolvedValue();
    ctx.getMock(JobRepository).queue.mockResolvedValue();
    const { user } = await ctx.newUser();
    const originalPath = join(folder.path, 'P1000001.RW2');
    const files = {
      editorSidecar: join(folder.path, 'P1000001.xmp'),
      immichSidecar: join(folder.path, 'P1000001.RW2.xmp'),
      copy: join(folder.path, 'P1000001.RW2.edit.jpg'),
    };
    for (const path of [originalPath, ...Object.values(files)]) {
      await write(path, 'stand-in');
    }
    const { asset } = await ctx.newAsset({ ownerId: user.id, originalPath, type: AssetType.Image });
    await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Sidecar, path: files.immichSidecar });

    await sut.handleAssetDeletion({ id: asset.id, deleteOnDisk: true });

    expect(ctx.getMock(JobRepository).queue).toHaveBeenCalledWith({
      name: JobName.FileDelete,
      data: { files: [files.immichSidecar, originalPath, files.editorSidecar, files.copy] },
    });
  });
});

describe('moving an original', () => {
  it('takes its sidecar and rendered copy along, keeping the names the editor looks for', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-follow-'));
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
    const originalPath = join(upload, 'P1000001.RW2');
    const sidecarPath = join(upload, 'P1000001.xmp');
    const copyPath = join(upload, 'P1000001.RW2.edit.jpg');
    await write(originalPath, 'raw stand-in');
    await write(sidecarPath, 'sidecar stand-in');
    await write(copyPath, 'copy stand-in');
    const { asset } = await ctx.newAsset({
      ownerId: user.id,
      originalPath,
      originalFileName: 'P1000001.RW2',
      type: AssetType.Image,
      fileCreatedAt: new Date('2016-12-16T10:00:00Z'),
      localDateTime: new Date('2016-12-16T10:00:00Z'),
    });
    await ctx.newExif({ assetId: asset.id, fileSizeInByte: 'raw stand-in'.length });
    await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Sidecar, path: sidecarPath });

    await sut.handleMigrationSingle({ id: asset.id });

    const moved = await ctx.get(AssetRepository).getById(asset.id, { files: true });
    expect(moved!.originalPath).not.toBe(originalPath);
    const stem = moved!.originalPath.slice(0, -'.RW2'.length);
    expect(moved!.files).toEqual([expect.objectContaining({ type: AssetFileType.Sidecar, path: `${stem}.xmp` })]);
    await expect(readFile(`${stem}.xmp`, 'utf8')).resolves.toBe('sidecar stand-in');
    await expect(readFile(`${moved!.originalPath}.edit.jpg`, 'utf8')).resolves.toBe('copy stand-in');
    expect([originalPath, sidecarPath, copyPath].filter((path) => existsSync(path))).toEqual([]);
  });
});
