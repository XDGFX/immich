import { UnauthorizedException } from '@nestjs/common';
import request from 'supertest';
import { FotufilmController } from 'src/controllers/fotufilm.controller.js';
import { Permission } from 'src/enum.js';
import { FotufilmService } from 'src/services/fotufilm.service.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

// Immich fork: Adobe's camera profiles reach only an authenticated user, and are never cached.
describe(FotufilmController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(FotufilmService);
  const id = factory.uuid();

  beforeAll(async () => {
    ctx = await controllerSetup(FotufilmController, [{ provide: FotufilmService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  describe('GET /fotufilm/assets/:id/camera-profiles/:name', () => {
    it('refuses a request that is not authenticated, without asking for the profile', async () => {
      ctx.authenticate.mockRejectedValue(new UnauthorizedException());

      const { status } = await request(ctx.getHttpServer()).get(
        `/fotufilm/assets/${id}/camera-profiles/Adobe%20Standard`,
      );

      expect(status).toBe(401);
      expect(service.getCameraProfile).not.toHaveBeenCalled();
    });

    it("needs the asset's read permission, and sends the profile's bytes uncached", async () => {
      const auth = factory.auth();
      ctx.authenticate.mockResolvedValue(auth);
      service.getCameraProfile.mockResolvedValue(Buffer.from('profile bytes'));

      const response = await request(ctx.getHttpServer())
        .get(`/fotufilm/assets/${id}/camera-profiles/Adobe%20Standard`)
        .buffer(true);

      expect(ctx.authenticate).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: expect.objectContaining({ permission: Permission.AssetRead }) }),
      );
      expect(service.getCameraProfile).toHaveBeenCalledWith(auth, id, 'Adobe Standard');
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('private, no-store');
      expect(response.headers['content-type']).toBe('application/octet-stream');
      expect(Buffer.from(response.body as Buffer).toString()).toBe('profile bytes');
    });
  });

  describe('GET /fotufilm/assets/:id/original', () => {
    it('needs authentication with the asset read permission', async () => {
      ctx.authenticate.mockRejectedValue(new UnauthorizedException());

      const { status } = await request(ctx.getHttpServer()).get(`/fotufilm/assets/${id}/original`);

      expect(status).toBe(401);
      expect(service.getOriginal).not.toHaveBeenCalled();
      expect(ctx.authenticate).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: expect.objectContaining({ permission: Permission.AssetRead }) }),
      );
    });
  });
});
