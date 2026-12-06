import { newEdit, type Edit, type Point } from '@immich/edit-model';
import { UnauthorizedException } from '@nestjs/common';
import request from 'supertest';
import { FotufilmController } from 'src/controllers/fotufilm.controller.js';
import { Permission } from 'src/enum.js';
import { FotufilmService } from 'src/services/fotufilm.service.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

/** An edit with a point curve and a vignette style, as the develop panels make one. */
const developed = () => {
  const edit = newEdit({ id: 'session-1', name: 'Curves' });
  edit.parts.light.curveRgb = [
    [0, 20],
    [128, 140],
    [255, 236],
  ];
  edit.parts.effects.vignetteStyle = 'paint-overlay';
  return edit;
};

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
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-type']).toBe('application/octet-stream');
      expect(Buffer.from(response.body as Buffer).toString()).toBe('profile bytes');
    });
  });

  const save = (edit: Edit) => {
    ctx.authenticate.mockResolvedValue(factory.auth());
    return request(ctx.getHttpServer()).put(`/fotufilm/assets/${id}/edits`).send({ edit });
  };

  describe('PUT /fotufilm/assets/:id/edits', () => {
    it('takes an edit with a point curve, a falling one included, and a vignette style', async () => {
      const edit = developed();

      const { status } = await save(edit);

      expect(status).toBe(200);
      expect(service.saveEdit).toHaveBeenCalledWith(expect.anything(), id, { edit });
    });

    it.each([
      [
        'whose points do not move rightwards',
        [
          [0, 0],
          [128, 140],
          [128, 150],
          [255, 255],
        ],
      ],
      ['of one point', [[0, 0]]],
      [
        'beyond 0–255',
        [
          [0, 0],
          [255, 300],
        ],
      ],
      ['with a point that is not a pair', [[0, 0], [128], [255, 255]]],
    ] as [string, Point[]][])('refuses a curve %s, without saving', async (_, curve) => {
      const edit = developed();
      edit.parts.light.curveRgb = curve;

      const { status } = await save(edit);

      expect(status).toBe(400);
      expect(service.saveEdit).not.toHaveBeenCalled();
    });

    it("refuses a vignette style that is not one of Lightroom's three", async () => {
      const edit = developed();
      edit.parts.effects.vignetteStyle = 'oval' as never;

      const { status } = await save(edit);

      expect(status).toBe(400);
      expect(service.saveEdit).not.toHaveBeenCalled();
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
