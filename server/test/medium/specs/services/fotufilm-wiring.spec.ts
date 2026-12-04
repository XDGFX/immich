import { newEdit, writeSidecar, type Edit } from '@immich/edit-model';
import { Reflector } from '@nestjs/core';
import { Kysely } from 'kysely';
import { mkdtempDisposable, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AssetType, ImmichWorker, JobName } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import { FotufilmRenderRepository } from 'src/repositories/fotufilm-render.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { TagRepository } from 'src/repositories/tag.repository.js';
import { DB } from 'src/schema/index.js';
import { FotufilmService } from 'src/services/fotufilm.service.js';
import { MetadataService } from 'src/services/metadata.service.js';
import type { JobItem } from 'src/types.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

// Immich fork: the wiring between Immich and the fork's service, end to end: Immich's own metadata
// jobs, and events delivered by a real EventRepository to the handlers its discovery finds.

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const fotufilm = newMediumService(FotufilmService, {
    database: defaultDatabase,
    real: [AccessRepository, AssetRepository, FotufilmEditRepository, MetadataRepository, StorageRepository],
    mock: [EventRepository, FotufilmRenderRepository, JobRepository, LoggingRepository],
  });
  const metadata = newMediumService(MetadataService, {
    database: defaultDatabase,
    real: [
      AssetRepository,
      AssetJobRepository,
      ConfigRepository,
      MetadataRepository,
      StorageRepository,
      SystemMetadataRepository,
      TagRepository,
    ],
    mock: [EventRepository, JobRepository, LoggingRepository],
  });

  const events = new EventRepository(
    { get: (token: unknown) => (token === Reflector ? new Reflector() : fotufilm.sut) } as never,
    { getWorker: () => ImmichWorker.Microservices } as never,
    LoggingRepository.create(),
  );
  events.setup({ services: [FotufilmService] });
  // Immich's metadata service emits through the real repository, so the fork hears it as in the app.
  metadata.ctx
    .getMock(EventRepository)
    .emit.mockImplementation((...args: unknown[]) => (events.emit as (...args: unknown[]) => Promise<void>)(...args));

  const queued: JobItem[] = [];
  fotufilm.ctx.getMock(JobRepository).queue.mockImplementation((item) => {
    queued.push(item);
    return Promise.resolve();
  });
  metadata.ctx.getMock(JobRepository).queue.mockResolvedValue();
  metadata.ctx.getMock(JobRepository).queueAll.mockResolvedValue();

  /** Runs the sidecar jobs the fork queued as Immich's job service chains them: check, then extract. */
  const runSidecarJobs = async () => {
    for (const job of queued.splice(0)) {
      if (job.name !== JobName.SidecarCheck) {
        continue;
      }
      await metadata.sut.handleSidecarCheck(job.data);
      await metadata.sut.handleMetadataExtraction(job.data);
    }
  };

  return { fotufilm: fotufilm.sut, metadata: metadata.sut, ctx: fotufilm.ctx, events, runSidecarJobs };
};

const newOriginal = async (ctx: ReturnType<typeof setup>['ctx'], folder: string, name: string) => {
  const { user } = await ctx.newUser();
  const originalPath = join(folder, name);
  await writeFile(originalPath, 'not read by these tests');
  const { asset } = await ctx.newAsset({
    ownerId: user.id,
    originalPath,
    originalFileName: name,
    type: AssetType.Image,
  });
  await ctx.newExif({ assetId: asset.id, description: '' });
  return { auth: factory.auth({ user }), asset };
};

const editWith = (id: string, exposure: number): Edit => {
  const edit = newEdit({ id, name: '5 Dec 2026' });
  edit.parts.light.exposure = exposure;
  return edit;
};

const rating = (ctx: ReturnType<typeof setup>['ctx'], assetId: string) =>
  ctx.database.selectFrom('asset_exif').select('rating').where('assetId', '=', assetId).executeTakeFirstOrThrow();

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe('the fork and Immich', () => {
  it("has Immich re-read the sidecar after a save, so the JPEG keeps the rating its raw's sidecar gave it", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-wiring-'));
    const { fotufilm, ctx, runSidecarJobs } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'DSC_0002.JPG');
    await ctx.get(MetadataRepository).writeTags(join(folder.path, 'DSC_0002.xmp'), { Rating: 4 });

    await fotufilm.saveEdit(auth, asset.id, { edit: editWith('session-1', 0.5) });
    await runSidecarJobs();

    await expect(rating(ctx, asset.id)).resolves.toEqual({ rating: 4 });
  });

  it("reads a sidecar another app changed into the cache when Immich extracts the original's metadata", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-wiring-'));
    const { fotufilm, metadata, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000010.RW2');
    const ours = editWith('session-1', 0.5);
    await fotufilm.saveEdit(auth, asset.id, { edit: ours });
    const theirs = editWith('elsewhere', -1);
    await writeFile(
      join(folder.path, 'P1000010.xmp'),
      writeSidecar(undefined, { edits: [ours, theirs], currentId: theirs.id }),
    );

    await metadata.handleMetadataExtraction({ id: asset.id });

    await expect(fotufilm.getEdits(auth, asset.id)).resolves.toMatchObject({
      currentId: theirs.id,
      edits: [ours, theirs],
    });
  });

  it('rebuilds a wiped cache when a library scan finishes a batch of originals', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-wiring-'));
    const { fotufilm, ctx, events } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path, 'P1000011.RW2');
    await fotufilm.saveEdit(auth, asset.id, { edit: editWith('session-1', 0.5) });
    const before = await fotufilm.getEdits(auth, asset.id);
    await ctx.database.deleteFrom('fotufilm_edit').execute();
    await ctx.database.deleteFrom('fotufilm_original').execute();

    await events.emit('JobSuccess', {
      job: {
        name: JobName.LibrarySyncAssets,
        data: {
          libraryId: 'library',
          importPaths: [folder.path],
          exclusionPatterns: [],
          assetIds: [asset.id],
          progressCounter: 0,
          totalAssets: 1,
        },
      },
    });

    await expect(fotufilm.getEdits(auth, asset.id)).resolves.toEqual(before);
  });
});
