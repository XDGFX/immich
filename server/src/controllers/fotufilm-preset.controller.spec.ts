import request from 'supertest';
import { FotufilmPresetController } from 'src/controllers/fotufilm-preset.controller.js';
import { FotufilmPresetService } from 'src/services/fotufilm-preset.service.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

// Immich fork: a maker's logo is served from this origin, and an SVG can carry a script.
describe(`${FotufilmPresetController.name}: maker logos`, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(FotufilmPresetService);

  beforeAll(async () => {
    ctx = await controllerSetup(FotufilmPresetController, [{ provide: FotufilmPresetService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  it('sends an SVG sandboxed, so a script in one cannot run if the logo is opened by itself', async () => {
    ctx.authenticate.mockResolvedValue(factory.auth());
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.domain)</script></svg>';
    service.getMakerLogo.mockResolvedValue({ data: Buffer.from(svg), contentType: 'image/svg+xml' });

    const response = await request(ctx.getHttpServer()).get('/fotufilm/maker-logos/acme-film').buffer(true);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('image/svg+xml');
    const policy = String(response.headers['content-security-policy'])
      .split(';')
      .map((directive) => directive.trim());
    // `sandbox` with no allowance: no scripts, and an origin of its own.
    expect(policy).toContain('sandbox');
    expect(policy).toContain("default-src 'none'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
});
