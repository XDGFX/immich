// Immich fork: a region of a cropped, straightened, sharpened and noise-reduced frame at half scale
// (as a zoomed preview asks for it) is that area of the frame rendered whole at half size, its margin
// covering the film's apron and the scene pass's reach; and with clarity on, a region of such a frame
// is refused for the whole frame (`wholeFrame`). It prints the comparison. Needs the bundle and
// originals/d3200.nef in the fixtures directory.
import { expect, test } from '#test/medium/fixtures.ts';
import { newEdit, toEngineRequest } from '@immich/edit-model';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const bundle = new URL('../../static/engine/immich-engine.js', import.meta.url);
const fixtures = process.env.IMMICH_ENGINE_FIXTURES || join(homedir(), '.cache', 'immich-engine-fixtures');
const RAW = 'originals/d3200.nef';
const SCALE = 0.5;

test("a region at half scale is that area of the half-size frame; a grid stage's region of a cropped frame is refused", async ({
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
      const whole = await engine.render(engine.createSession(), image, asked, {
        maxEdge: Math.round(Math.max(full.width, full.height) * scale),
      });
      const region = {
        x: Math.round(whole.width * 0.4),
        y: Math.round(whole.height * 0.3),
        width: 300,
        height: 200,
      };
      const part = await engine.render(engine.createSession(), image, asked, { region, scale });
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
      const refused = await engine
        .render(engine.createSession(), image, clearer, { region, scale })
        .then(() => false)
        .catch((error: { wholeFrame?: boolean }) => error.wholeFrame === true);
      return { whole: [whole.width, whole.height], part: [part.width, part.height], largest, differing, refused };
    },
    { asked: request, clearer: clear, scale: SCALE },
  );

  console.log(`REGION ${JSON.stringify(outcome)}`);
  expect(outcome.part).toEqual([300, 200]);
  expect(outcome.largest).toBeLessThanOrEqual(1);
  expect(outcome.refused).toBe(true);
});
