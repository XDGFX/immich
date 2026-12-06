import type { OriginalLens } from '@immich/edit-model';
import { Kysely } from 'kysely';
import { mkdtempDisposable, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FotufilmErrorCode } from 'src/dtos/fotufilm.dto.js';
import { AssetType } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import { FotufilmRenderRepository, RenderError } from 'src/repositories/fotufilm-render.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { DB } from 'src/schema/index.js';
import { FotufilmLensUnavailableException, FotufilmService } from 'src/services/fotufilm.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

// Immich fork: lens profiles and the original's lens reach only a user who may read the asset.

let defaultDatabase: Kysely<DB>;

const setup = () =>
  newMediumService(FotufilmService, {
    database: defaultDatabase,
    real: [AccessRepository, AssetRepository, FotufilmEditRepository],
    mock: [FotufilmRenderRepository, LoggingRepository],
  });

const newOriginal = async (ctx: ReturnType<typeof setup>['ctx'], folder: string) => {
  const { user } = await ctx.newUser();
  const originalPath = join(folder, 'FRAME_0401.RW2');
  await writeFile(originalPath, 'a placeholder the tests never decode');
  const { asset } = await ctx.newAsset({
    ownerId: user.id,
    originalPath,
    originalFileName: 'FRAME_0401.RW2',
    type: AssetType.Image,
  });
  return { auth: factory.auth({ user }), asset, originalPath };
};

// An invented lens and profile.
const PROFILE = {
  file: 'EXAMPLE CAM (EXAMPLE 12-60mm F3.5-5.6) - RAW.lcp',
  digest: '0123456789abcdef0123456789abcdef',
};
const LENS: OriginalLens = {
  make: 'Example',
  model: 'EXAMPLE 12-60mm F3.5-5.6',
  focalLength: 25,
  aperture: 5.6,
  distance: null,
  builtIn: { kind: 'rw2-distortion', chromaticAberration: false, vignetting: false },
  adobe: [{ name: 'Adobe (EXAMPLE 12-60mm F3.5-5.6)', ...PROFILE, maker: 'Example', model: 'x', matches: true }],
  lensfun: [],
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe('lens profiles', () => {
  it('serves a lens profile to a user with access to the asset, and refuses one without', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lens-'));
    const { sut, ctx } = setup();
    const owner = await newOriginal(ctx, folder.path);
    const { user: stranger } = await ctx.newUser();
    const blob = Buffer.from('an opaque lens profile blob');
    const render = ctx.getMock(FotufilmRenderRepository);
    render.lensProfile.mockResolvedValue(blob);

    await expect(sut.getLensProfile(owner.auth, owner.asset.id, PROFILE)).resolves.toEqual(blob);
    expect(render.lensProfile).toHaveBeenCalledExactlyOnceWith(owner.originalPath, PROFILE);

    await expect(sut.getLensProfile(factory.auth({ user: stranger }), owner.asset.id, PROFILE)).rejects.toThrow();
    expect(render.lensProfile).toHaveBeenCalledTimes(1);
  });

  it("passes the original's lens through with its description", async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lens-'));
    const { sut, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path);
    ctx.getMock(FotufilmRenderRepository).original.mockResolvedValue({
      width: 10,
      height: 10,
      orientation: 1,
      asShotWhite: null,
      cameraModel: null,
      cameraProfiles: [],
      lens: LENS,
    });

    await expect(sut.getOriginal(auth, asset.id)).resolves.toMatchObject({ lens: LENS, problem: null });
  });

  it('answers lens-unavailable when immich-render has no such profile', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'fotufilm-lens-'));
    const { sut, ctx } = setup();
    const { auth, asset } = await newOriginal(ctx, folder.path);
    ctx
      .getMock(FotufilmRenderRepository)
      .lensProfile.mockRejectedValue(new RenderError('lens-unavailable', 'No profiles folder', 404));

    const refusal = await sut.getLensProfile(auth, asset.id, PROFILE).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(FotufilmLensUnavailableException);
    expect((refusal as FotufilmLensUnavailableException).getResponse()).toMatchObject({
      code: FotufilmErrorCode.LensUnavailable,
    });
  });
});
