import { newEdit, readSidecar, updatedProcess } from '@immich/edit-model';
import { Kysely } from 'kysely';
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AssetType } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import { FotufilmRenderRepository } from 'src/repositories/fotufilm-render.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { DB } from 'src/schema/index.js';
import { FotufilmService } from 'src/services/fotufilm.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

// Immich fork: updating an edit to a newer process version, with a synthetic process version 2.
// Only version 1 exists; the server reads the current one from the edit model, so this spec
// replaces that one constant and production code has no path of its own for the test.
vi.mock('@immich/edit-model', async (original) => ({
  ...(await original<typeof import('@immich/edit-model')>()),
  PROCESS_VERSION: 2,
}));

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const medium = newMediumService(FotufilmService, {
    database: defaultDatabase,
    real: [AccessRepository, AssetRepository, FotufilmEditRepository, MetadataRepository, StorageRepository],
    mock: [EventRepository, FotufilmRenderRepository, JobRepository, LoggingRepository],
  });
  medium.ctx.getMock(JobRepository).queue.mockResolvedValue();
  return medium;
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe('updating to the current process version', () => {
  it('reports the current process version and never moves an older edit onto it', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-pv-'));
    const { sut, ctx } = setup();
    const { user } = await ctx.newUser();
    const originalPath = join(folder.path, 'P1000001.RW2');
    await writeFile(originalPath, 'a raw');
    const { asset } = await ctx.newAsset({ ownerId: user.id, originalPath, type: AssetType.Image });
    const auth = factory.auth({ user });
    const old = newEdit({ id: 'made-on-1', name: 'Portra 400 · 4 Dec 2026' });
    old.processVersion = 1;
    old.parts.light.exposure = 0.5;
    await sut.saveEdit(auth, asset.id, { edit: old });

    // Another edit saved on the current version rewrites the sidecar; the old edit keeps its own.
    const updated = updatedProcess(old, { id: 'made-on-2', current: 2 });
    await expect(sut.saveEdit(auth, asset.id, { edit: updated })).resolves.toMatchObject({ processVersion: 2 });

    const read = readSidecar(await readFile(join(folder.path, 'P1000001.xmp'), 'utf8'));
    expect(read.kind === 'edits' && read.edits.map((edit) => [edit.id, edit.processVersion])).toEqual([
      ['made-on-1', 1],
      ['made-on-2', 2],
    ]);
  });

  it('refuses an edit on a process version newer than the current one', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-pv-'));
    const { sut, ctx } = setup();
    const { user } = await ctx.newUser();
    const originalPath = join(folder.path, 'P1000002.RW2');
    await writeFile(originalPath, 'a raw');
    const { asset } = await ctx.newAsset({ ownerId: user.id, originalPath, type: AssetType.Image });
    const future = newEdit({ id: 'future', name: 'n' });
    future.processVersion = 3;

    await expect(sut.saveEdit(factory.auth({ user }), asset.id, { edit: future })).rejects.toThrow(/newer/);
  });
});
