// Immich fork: a render names its colour space, that of a page canvas (sRGB in Firefox) unless one is
// asked for, and an 8-bit
// sRGB render (the developer's own encoding) is the Display P3 render as the app converts it
// (display-pixels.ts p3ToSrgb) but for highlights clipped in P3, which it maps otherwise: on the
// D3200, 0.4% of values more than one level apart, at most 15 (a clipped yellow-white). It prints
// the comparison. Needs the bundle and originals/d3200.nef in the fixtures directory.
import { expect, test } from '#test/medium/fixtures.ts';
import { newEdit, toEngineRequest } from '@immich/edit-model';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const bundle = new URL('../../static/engine/immich-engine.js', import.meta.url);
const fixtures = process.env.IMMICH_ENGINE_FIXTURES || join(homedir(), '.cache', 'immich-engine-fixtures');
const RAW = 'originals/d3200.nef';

test('a render names its space, and an sRGB one is the Display P3 one converted but for clipped highlights', async ({
  page,
  browserName,
}) => {
  test.setTimeout(600_000);
  expect(existsSync(bundle), `No engine bundle at ${bundle.pathname}: copy or build static/engine`).toBe(true);
  expect(existsSync(join(fixtures, RAW)), `No ${RAW} in ${fixtures}: fetch the fixtures`).toBe(true);
  await page.route('**/color-space-test.nef', (route) =>
    route.fulfill({ body: readFileSync(join(fixtures, RAW)), contentType: 'application/octet-stream' }),
  );
  await page.goto('/engine/immich-engine.js');
  const request = toEngineRequest(newEdit({ id: 'color-space', name: 'color-space' }));

  const outcome = await page.evaluate(async (asked) => {
    type Render = { pixels: Uint8ClampedArray; colorSpace: string; backend: string };
    const engine = (await import(/* @vite-ignore */ '/engine/immich-engine.js')) as {
      openOriginal: (file: File) => Promise<unknown>;
      createSession: () => unknown;
      render: (
        session: unknown,
        image: unknown,
        request: unknown,
        options: { maxEdge: number; colorSpace?: string },
      ) => Promise<Render>;
    };
    const { p3ToSrgb } = (await import(/* @vite-ignore */ '/src/lib/darkroom/display-pixels.ts')) as {
      p3ToSrgb: (pixels: Uint8ClampedArray) => Uint8ClampedArray;
    };
    const response = await fetch('/color-space-test.nef');
    const bytes = await response.arrayBuffer();
    const image = await engine.openOriginal(new File([bytes], 'color-space-test.nef'));
    const session = engine.createSession();
    const chosen = await engine.render(session, image, asked, { maxEdge: 1200 });
    const p3 = await engine.render(session, image, asked, { maxEdge: 1200, colorSpace: 'display-p3' });
    const srgb = await engine.render(session, image, asked, { maxEdge: 1200, colorSpace: 'srgb' });
    const converted = p3ToSrgb(p3.pixels);
    let largest = 0;
    let differing = 0;
    const over = [0, 0, 0, 0];
    let sum = 0;
    let worst = '';
    let channels = 0;
    for (let index = 0; index < converted.length; index++) {
      if (index % 4 === 3) {
        continue;
      }
      channels++;
      const difference = Math.abs(converted[index] - srgb.pixels[index]);
      sum += difference;
      if (difference > largest) {
        const at = index - (index % 4);
        worst = `p3 ${[...p3.pixels.subarray(at, at + 3)]} -> app ${[...converted.subarray(at, at + 3)]} engine ${[...srgb.pixels.subarray(at, at + 3)]}`;
      }
      largest = Math.max(largest, difference);
      differing += difference > 0 ? 1 : 0;
      for (const [slot, limit] of [1, 2, 4, 8].entries()) {
        over[slot] += difference > limit ? 1 : 0;
      }
    }
    return {
      spaces: [chosen.colorSpace, p3.colorSpace, srgb.colorSpace],
      backends: [p3.backend, srgb.backend],
      largest,
      share: differing / channels,
      overShares: over.map((count) => (count / channels).toFixed(5)),
      mean: (sum / channels).toFixed(3),
      worst,
    };
  }, request);

  console.log(`${browserName}: ${JSON.stringify(outcome)}`);
  expect(outcome.spaces).toEqual([browserName === 'firefox' ? 'srgb' : 'display-p3', 'display-p3', 'srgb']);
  expect(outcome.backends[0]).toBe(outcome.backends[1]);
  // More than one level apart: under 1% of values.
  expect(Number(outcome.overShares[0])).toBeLessThan(0.01);
});
