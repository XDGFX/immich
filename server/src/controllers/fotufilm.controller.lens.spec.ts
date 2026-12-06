import { UnauthorizedException } from '@nestjs/common';
import request from 'supertest';
import { FotufilmController } from 'src/controllers/fotufilm.controller.js';
import { Permission } from 'src/enum.js';
import { FotufilmService } from 'src/services/fotufilm.service.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

// Immich fork: Adobe's lens profiles reach only an authenticated user, and are never cached.
describe(`${FotufilmController.name}: lens profiles`, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(FotufilmService);
  const id = factory.uuid();
  const digest = '0123456789abcdef0123456789abcdef';
  const file = 'EXAMPLE CAM (EXAMPLE 12-60mm F3.5-5.6) - RAW.lcp';

  beforeAll(async () => {
    ctx = await controllerSetup(FotufilmController, [{ provide: FotufilmService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  it('refuses a request that is not authenticated, without asking for the profile', async () => {
    ctx.authenticate.mockRejectedValue(new UnauthorizedException());

    const { status } = await request(ctx.getHttpServer()).get(`/fotufilm/assets/${id}/lens-profile`).query({ digest });

    expect(status).toBe(401);
    expect(service.getLensProfile).not.toHaveBeenCalled();
  });

  it("needs the asset's read permission, and sends the profile's bytes uncached", async () => {
    const auth = factory.auth();
    ctx.authenticate.mockResolvedValue(auth);
    service.getLensProfile.mockResolvedValue(Buffer.from('lens profile bytes'));

    const response = await request(ctx.getHttpServer())
      .get(`/fotufilm/assets/${id}/lens-profile`)
      .query({ file, digest })
      .buffer(true);

    expect(ctx.authenticate).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ permission: Permission.AssetRead }) }),
    );
    expect(service.getLensProfile).toHaveBeenCalledWith(auth, id, { file, digest });
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-type']).toBe('application/octet-stream');
    expect(Buffer.from(response.body as Buffer).toString()).toBe('lens profile bytes');
  });

  it.each([
    ['neither a file nor a digest', {}],
    ['a file name with a path in it', { file: '../other/profile.lcp' }],
    ['a digest that is not an MD5', { digest: 'not-a-digest' }],
  ])('refuses %s', async (_, query) => {
    ctx.authenticate.mockResolvedValue(factory.auth());

    const { status } = await request(ctx.getHttpServer()).get(`/fotufilm/assets/${id}/lens-profile`).query(query);

    expect(status).toBe(400);
    expect(service.getLensProfile).not.toHaveBeenCalled();
  });
});
