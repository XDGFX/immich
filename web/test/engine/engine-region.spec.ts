// Immich fork: a region of a cropped, straightened, sharpened and noise-reduced frame at half scale
// (as a zoomed preview asks for it) is that area of the frame rendered whole at half size, its margin
// covering the film's apron and the scene pass's reach. With clarity on, a region of such a frame is
// first refused (`wholeFrame`) while the grids are built from the whole frame (`ready`), then is that
// area too. It prints the comparisons. Needs the bundle and originals/d3200.nef in the fixtures directory.
import { expect, test } from '#test/medium/fixtures.ts';
import { newEdit, toEngineRequest } from '@immich/edit-model';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const bundle = new URL('../../static/engine/immich-engine.js', import.meta.url);
const fixtures = process.env.IMMICH_ENGINE_FIXTURES || join(homedir(), '.cache', 'immich-engine-fixtures');
const RAW = 'originals/d3200.nef';
const SCALE = 0.5;

test("a region at half scale is that area of the half-size frame, a grid stage's once its grids are built", async ({
  page,
}) => {
  test.setTimeout(600_000);
  expect(existsSync(bundle), `No engine bundle at ${bundle.pathname}: copy or build static/engine`).toBe(true);
  expect(existsSync(join(fixtures, RAW)), `No ${RAW} in ${fixtures}: fetch the fixtures`).toBe(true);
  await page.route('**/region-test.nef', (route) =>
    route.fulfill({ body: readFileSync(join(fixtures, RAW)), contentType: 'application/octet-stream' }),
  );
  await page.goto('/engine/immich-engine.js');
  const edit = newEdit({ id: 'region', name: 'region' });
  Object.assign(edit.parts.crop, { left: 0.1, top: 0.05, right: 0.85, bottom: 0.9, angle: 3 });
  Object.assign(edit.parts.detail, { sharpenAmount: 80, noiseLuminance: 40 });
  const request = toEngineRequest(edit);
  const clear = toEngineRequest({ ...edit, parts: { ...edit.parts, light: { ...edit.parts.light, clarity: 40 } } });

  const outcome = await page.evaluate(
    async ({ asked, clearer, scale }) => {
      type Render = { pixels: Uint8ClampedArray; width: number; height: number };
      type Region = { x: number; y: number; width: number; height: number };
      const engine = (await import(/* @vite-ignore */ '/engine/immich-engine.js')) as {
        openOriginal: (file: File) => Promise<unknown>;
        createSession: () => unknown;
        frameSize: (image: unknown, request: unknown) => { width: number; height: number };
        render: (
          session: unknown,
          image: unknown,
          request: unknown,
          options: { maxEdge?: number; region?: Region; scale?: number },
        ) => Promise<Render>;
      };
      const response = await fetch('/region-test.nef');
      const image = await engine.openOriginal(new File([await response.arrayBuffer()], 'region-test.nef'));
      const full = engine.frameSize(image, asked);
      const compare = async (request: unknown) => {
        // The region first: a whole frame at its scale would keep the grids it needs.
        const region = {
          x: Math.round(full.width * scale * 0.4),
          y: Math.round(full.height * scale * 0.3),
          width: 300,
          height: 200,
        };
        const session = engine.createSession();
        let refused = false;
        const part = await engine
          .render(session, image, request, { region, scale })
          .catch(async (error: { wholeFrame?: boolean; ready?: Promise<unknown> }) => {
            refused = error.wholeFrame === true;
            await error.ready;
            return engine.render(session, image, request, { region, scale });
          });
        const whole = await engine.render(engine.createSession(), image, request, {
          maxEdge: Math.round(Math.max(full.width, full.height) * scale),
        });
        let largest = 0;
        let differing = 0;
        for (let row = 0; row < region.height; row++) {
          for (let column = 0; column < region.width; column++) {
            for (let channel = 0; channel < 3; channel++) {
              const a = part.pixels[(row * region.width + column) * 4 + channel];
              const b = whole.pixels[((region.y + row) * whole.width + region.x + column) * 4 + channel];
              largest = Math.max(largest, Math.abs(a - b));
              differing += a === b ? 0 : 1;
            }
          }
        }
        return { whole: [whole.width, whole.height], part: [part.width, part.height], largest, differing, refused };
      };
      return { plain: await compare(asked), clear: await compare(clearer) };
    },
    { asked: request, clearer: clear, scale: SCALE },
  );

  console.log(`REGION ${JSON.stringify(outcome)}`);
  for (const compared of [outcome.plain, outcome.clear]) {
    expect(compared.part).toEqual([300, 200]);
    expect(compared.differing).toBe(0);
  }
  expect([outcome.plain.refused, outcome.clear.refused]).toEqual([false, true]);
});
