import {
  newEdit,
  presetDescription,
  presetName,
  presetPartsFrom,
  seededRandom,
  type PresetParts,
} from '@immich/edit-model';
import { schemaDiff, schemaFromCode, schemaFromDatabase } from '@immich/sql-tools';
import { NotFoundException } from '@nestjs/common';
import { Kysely } from 'kysely';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { FotufilmPresetRepository } from 'src/repositories/fotufilm-preset.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { immich_uuid_v7 } from 'src/schema/functions.js';
import { DB } from 'src/schema/index.js';
import { FotufilmPresetService } from 'src/services/fotufilm-preset.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

// Immich fork: presets on a real database; the name's random source is seeded through
// CryptoRepository.randomUUID, so a test can make two saves draw the same name.

let defaultDatabase: Kysely<DB>;

const SEED = 'preset-test-seed';

const setup = () => {
  const { sut, ctx } = newMediumService(FotufilmPresetService, {
    database: defaultDatabase,
    real: [FotufilmPresetRepository, StorageRepository],
    mock: [CryptoRepository, LoggingRepository],
  });
  ctx.getMock(CryptoRepository).randomUUID.mockReturnValue(SEED);
  return { sut, ctx };
};

const newAuth = async (ctx: ReturnType<typeof setup>['ctx']) => {
  const { user } = await ctx.newUser();
  return factory.auth({ user });
};

const wholeEdit = (exposure: number): PresetParts => {
  const edit = newEdit({ id: `edit-${exposure}`, name: '6 Dec 2026' });
  edit.parts.film.stock = 'kodak-portra-400';
  edit.parts.light.exposure = exposure;
  return presetPartsFrom(edit);
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

/** A generated PNG, standing in for a maker's logo. */
const png = () =>
  sharp({ create: { width: 4, height: 2, channels: 3, background: { r: 200, g: 30, b: 30 } } })
    .png()
    .toBuffer();

describe('fotufilm_preset schema', () => {
  it('matches the table in code after the migrations', async () => {
    const source = schemaFromCode({
      overrides: true,
      namingStrategy: 'default',
      uuidFunction: (version) => (version === 7 ? `${immich_uuid_v7.name}()` : 'uuid_generate_v4()'),
    });
    const target = await schemaFromDatabase({
      connection: { connectionType: 'url', url: process.env.IMMICH_TEST_POSTGRES_URL! },
    });
    const drift = schemaDiff(source, target, {
      tables: { ignoreExtra: true },
      functions: { ignoreExtra: true, ignoreMissing: true },
      extensions: { ignoreExtra: true, ignoreMissing: true },
      parameters: { ignoreExtra: true, ignoreMissing: true },
    });
    expect(drift.asSql().filter((statement) => statement.includes('fotufilm_preset'))).toEqual([]);
  });
});

describe(FotufilmPresetService.name, () => {
  describe('create', () => {
    it('generates a name once, unlike the names of the same user’s other presets', async () => {
      const { sut, ctx } = setup();
      const auth = await newAuth(ctx);
      const parts = wholeEdit(0.5);
      const drawn = presetName(parts, { taken: [], random: seededRandom(SEED) });

      const first = await sut.create(auth, { parts });
      const second = await sut.create(auth, { parts });

      expect(first).toMatchObject({ name: drawn, nameTyped: false, description: presetDescription(parts) });
      expect(second.name).not.toBe(drawn);
      expect(second.name).not.toBe('');
      expect(second.nameTyped).toBe(false);
    });

    it('does not count another user’s names as taken', async () => {
      const { sut, ctx } = setup();
      const parts = wholeEdit(0.5);
      const mine = await sut.create(await newAuth(ctx), { parts });
      const theirs = await sut.create(await newAuth(ctx), { parts });
      expect(theirs.name).toBe(mine.name);
    });

    it('keeps a typed name as typed', async () => {
      const { sut, ctx } = setup();
      const preset = await sut.create(await newAuth(ctx), { name: 'Harbour at dusk', parts: wholeEdit(0) });
      expect(preset).toMatchObject({ name: 'Harbour at dusk', nameTyped: true });
    });

    it('round-trips a partial preset without adding the parts it leaves out', async () => {
      const { sut, ctx } = setup();
      const auth = await newAuth(ctx);
      const parts = presetPartsFrom(newEdit({ id: 'e', name: 'n' }), ['light']);
      parts.light!.exposure = -0.7;

      const created = await sut.create(auth, { parts });
      const [listed] = await sut.getAll(auth);

      expect(created.parts).toEqual(parts);
      expect(listed.parts).toEqual(parts);
      expect(Object.keys(listed.parts)).toEqual(['light']);
    });
  });

  describe('update', () => {
    it('keeps the name when new parts are saved, and recomputes the description', async () => {
      const { sut, ctx } = setup();
      const auth = await newAuth(ctx);
      const before = wholeEdit(0);
      const after = wholeEdit(1.5);
      const created = await sut.create(auth, { parts: before });

      const updated = await sut.update(auth, created.id, { parts: after });

      expect(presetDescription(after)).not.toBe(presetDescription(before));
      expect(updated).toMatchObject({
        name: created.name,
        nameTyped: false,
        description: presetDescription(after),
        parts: after,
      });
    });

    it('renames to a typed name, which new parts never change', async () => {
      const { sut, ctx } = setup();
      const auth = await newAuth(ctx);
      const created = await sut.create(auth, { parts: wholeEdit(0) });

      await sut.update(auth, created.id, { name: 'Salt flats' });
      const updated = await sut.update(auth, created.id, { parts: wholeEdit(2) });

      expect(updated).toMatchObject({ name: 'Salt flats', nameTyped: true });
    });
  });

  describe('default preset', () => {
    it('is one per user: making another the default clears the first, and leaves other users alone', async () => {
      const { sut, ctx } = setup();
      const auth = await newAuth(ctx);
      const other = await newAuth(ctx);
      const theirs = await sut.create(other, { parts: wholeEdit(0), isDefault: true });
      const a = await sut.create(auth, { parts: wholeEdit(0), isDefault: true });
      const b = await sut.create(auth, { parts: wholeEdit(1), isDefault: true });

      const defaults = async (who: typeof auth) => {
        const presets = await sut.getAll(who);
        return presets.filter((preset) => preset.isDefault).map((preset) => preset.id);
      };
      expect(await defaults(auth)).toEqual([b.id]);
      expect(await defaults(other)).toEqual([theirs.id]);

      await sut.update(auth, a.id, { isDefault: true });
      expect(await defaults(auth)).toEqual([a.id]);

      await sut.update(auth, a.id, { isDefault: false });
      expect(await defaults(auth)).toEqual([]);
      expect(await defaults(other)).toEqual([theirs.id]);
    });

    it('is enforced by the database too', async () => {
      const { ctx } = setup();
      const auth = await newAuth(ctx);
      const row = { ownerId: auth.user.id, name: 'x', description: '', parts: {}, isDefault: true };
      await ctx.database.insertInto('fotufilm_preset').values(row).execute();
      await expect(ctx.database.insertInto('fotufilm_preset').values(row).execute()).rejects.toThrow();
    });
  });

  describe('another user’s preset', () => {
    it('is not listed, and cannot be updated or deleted', async () => {
      const { sut, ctx } = setup();
      const owner = await newAuth(ctx);
      const stranger = await newAuth(ctx);
      const preset = await sut.create(owner, { name: 'Mine', parts: wholeEdit(0) });

      expect(await sut.getAll(stranger)).toEqual([]);
      await expect(sut.update(stranger, preset.id, { name: 'Theirs' })).rejects.toBeInstanceOf(NotFoundException);
      await expect(sut.delete(stranger, preset.id)).rejects.toBeInstanceOf(NotFoundException);
      expect(await sut.getAll(owner)).toEqual([expect.objectContaining({ id: preset.id, name: 'Mine' })]);
    });
  });

  describe('delete', () => {
    it('removes the preset', async () => {
      const { sut, ctx } = setup();
      const auth = await newAuth(ctx);
      const preset = await sut.create(auth, { parts: wholeEdit(0) });
      await sut.delete(auth, preset.id);
      expect(await sut.getAll(auth)).toEqual([]);
      await expect(sut.delete(auth, preset.id)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('getMakerLogo', () => {
    let root: string;
    let logos: string;

    beforeEach(async () => {
      root = await mkdtemp(join(tmpdir(), 'fotufilm-logos-'));
      logos = join(root, 'logos');
      await mkdir(logos);
      process.env.IMMICH_FOTUFILM_LOGOS = logos;
    });

    afterEach(async () => {
      delete process.env.IMMICH_FOTUFILM_LOGOS;
      await rm(root, { recursive: true, force: true });
    });

    it('serves the maker’s file with its content type, webp before png before svg', async () => {
      const { sut, ctx } = setup();
      const auth = await newAuth(ctx);
      const image = await png();
      await writeFile(join(logos, 'acme-film.png'), image);
      await writeFile(join(logos, 'acme-film.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
      await writeFile(join(logos, 'vela.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');

      await expect(sut.getMakerLogo(auth, 'acme-film')).resolves.toEqual({ data: image, contentType: 'image/png' });
      await expect(sut.getMakerLogo(auth, 'vela')).resolves.toMatchObject({ contentType: 'image/svg+xml' });
    });

    it('is 404 for a maker without a logo', async () => {
      const { sut, ctx } = setup();
      await expect(sut.getMakerLogo(await newAuth(ctx), 'acme-film')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is 404 when no logos folder is set', async () => {
      const { sut, ctx } = setup();
      await writeFile(join(logos, 'acme-film.png'), await png());
      delete process.env.IMMICH_FOTUFILM_LOGOS;
      await expect(sut.getMakerLogo(await newAuth(ctx), 'acme-film')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('never follows a link out of the folder', async () => {
      const { sut, ctx } = setup();
      const outside = join(root, 'outside.png');
      await writeFile(outside, await png());
      await symlink(outside, join(logos, 'acme-film.png'));
      await expect(sut.getMakerLogo(await newAuth(ctx), 'acme-film')).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
