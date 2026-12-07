// Immich fork: a render on a session that already holds the frame (kept in the developer's worker
// and on the device, background-developer.js) comes out as a fresh session renders it. One session
// renders the D3200 raw at one exposure, another, then the first again; the last must match a
// new session's render of the first sample for sample. Chromium develops on WebGPU, Firefox on the
// CPU. Needs the bundle and originals/d3200.nef in the fixtures directory.
import { expect, test } from '#test/medium/fixtures.ts';
import { newEdit, toEngineRequest } from '@immich/edit-model';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const bundle = new URL('../../static/engine/immich-engine.js', import.meta.url);
const fixtures = process.env.IMMICH_ENGINE_FIXTURES || join(homedir(), '.cache', 'immich-engine-fixtures');
const RAW = 'originals/d3200.nef';

test('a render on a session that holds its frame matches a fresh one', async ({ page, browserName }) => {
  test.setTimeout(600_000);
  expect(existsSync(bundle), `No engine bundle at ${bundle.pathname}: copy or build static/engine`).toBe(true);
  expect(existsSync(join(fixtures, RAW)), `No ${RAW} in ${fixtures}: fetch the fixtures`).toBe(true);
  await page.route('**/resident-test.nef', (route) =>
    route.fulfill({ body: readFileSync(join(fixtures, RAW)), contentType: 'application/octet-stream' }),
  );
  await page.goto('/engine/immich-engine.js');
  const base = toEngineRequest(newEdit({ id: 'resident', name: 'resident' }));
  const at = (exposure: number) => ({ ...base, light: { ...base.light, exposure } });

  const outcome = await page.evaluate(
    async ({ first, second, expected }) => {
      type Render = { pixels: Uint8ClampedArray; width: number; height: number; backend: string };
      const engine = (await import(/* @vite-ignore */ '/engine/immich-engine.js')) as {
        openOriginal: (file: File) => Promise<unknown>;
        createSession: () => unknown;
        render: (session: unknown, image: unknown, request: unknown, options: { maxEdge: number }) => Promise<Render>;
      };
      const response = await fetch('/resident-test.nef');
      const bytes = await response.arrayBuffer();
      const image = await engine.openOriginal(new File([bytes], 'resident-test.nef'));
      const session = engine.createSession();
      const render = (on: unknown, request: unknown) => engine.render(on, image, request, { maxEdge: 2400 });
      // Until a session's developer is on the backend asked for (Chromium moves to WebGPU once warm).
      const warmed = async (on: unknown) => {
        let result = await render(on, first);
        for (let tries = 0; tries < 60 && result.backend !== expected; tries++) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          result = await render(on, first);
        }
        return result;
      };
      await warmed(session);
      performance.clearMarks();
      const a = await render(session, first);
      const b = await render(session, second);
      const again = await render(session, first);
      // What the page sent the worker for those three: a frame it already held is sent as nothing.
      const sent = performance
        .getEntriesByName('engine:sent')
        .map((mark) => ((mark as PerformanceMark).detail as { bytes: number }).bytes);
      const fresh = await warmed(engine.createSession());
      const differing = (x: Render, y: Render) => {
        let count = 0;
        for (let index = 0; index < x.pixels.length; index++) {
          if (x.pixels[index] !== y.pixels[index]) {
            count++;
          }
        }
        return count;
      };
      return {
        sent,
        backends: [a.backend, b.backend, again.backend, fresh.backend],
        size: [again.width, again.height, fresh.width, fresh.height],
        changed: differing(a, b),
        againFromFirst: differing(again, a),
        againFromFresh: differing(again, fresh),
      };
    },
    { first: at(0), second: at(1), expected: browserName === 'firefox' ? 'simd' : 'webgpu' },
  );

  const backend = browserName === 'firefox' ? 'simd' : 'webgpu';
  expect(outcome.backends).toEqual([backend, backend, backend, backend]);
  // WebGPU develops this frame as one tile, so it is kept; the CPU's tiles are read a piece at a time.
  expect(outcome.sent).toEqual(browserName === 'firefox' ? [] : [0, 0, 0]);
  expect(outcome.size[0]).toBe(outcome.size[2]);
  expect(outcome.size[1]).toBe(outcome.size[3]);
  // The second exposure changed the frame, so the third render did not simply repeat the last.
  expect(outcome.changed).toBeGreaterThan(0);
  expect(outcome.againFromFirst).toBe(0);
  expect(outcome.againFromFresh).toBe(0);
});
