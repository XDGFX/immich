// Immich fork: where a slider change's time goes in the darkroom, on the D3200 raw with the real
// engine, in each browser of the engine config. It reads the performance marks the darkroom
// (lib/darkroom/timing.ts) and the engine (immich-engine.js, render-session.js) leave, and prints a
// breakdown per change. It measures; it asserts only that every change was painted.
import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const fixtures = process.env.IMMICH_ENGINE_FIXTURES || join(homedir(), '.cache', 'immich-engine-fixtures');
const RAW = 'originals/d3200.nef';
const CHANGES = [0.3, 0.6, 0.2, 0.5, 0.1, 0.4];

type Mark = { name: string; at: number; detail: Record<string, unknown> | null };

test('a slider change, from input to the preview painted, and where its time goes', async ({
  page,
  data,
  api,
  app,
  browserName,
}) => {
  test.setTimeout(900_000);
  expect(existsSync(join(fixtures, RAW)), `No ${RAW} in ${fixtures}`).toBe(true);
  const bytes = new Uint8Array(readFileSync(join(fixtures, RAW)));
  const asset = factory.asset({ originalFileName: 'DSC_0001.NEF', originalPath: '/photos/DSC_0001.NEF' });
  data.addAssets(asset);
  api.on({ downloadAsset: () => ({ body: bytes, contentType: 'application/octet-stream' }) });
  const requests: { url: string; at: number }[] = [];
  page.on('request', (request) => {
    if (!request.url().includes('/engine/') && !request.url().includes('/@')) {
      requests.push({ url: new URL(request.url()).pathname, at: Date.now() });
    }
  });

  await page.goto(Route.viewAsset({ id: asset.id }));
  await app.viewer.waitForAsset(asset);
  await page.keyboard.press('e');
  const preview = page.getByTestId('darkroom-preview');
  await expect(preview).toHaveAttribute('data-engine', 'ready', { timeout: 300_000 });
  await expect.poll(async () => Number(await preview.getAttribute('data-frames')), { timeout: 300_000 }).toBeGreaterThan(0);
  const exposure = page
    .locator('[data-panel="light"]')
    .getByRole('slider', { name: 'darkroom_control_exposure', exact: true });
  const change = (value: number) =>
    exposure.evaluate((input: HTMLInputElement, next) => {
      performance.clearMarks();
      const at = performance.now();
      input.value = String(next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return { at, wall: Date.now() };
    }, value);
  // Warm: until the backend settles (Chromium moves to WebGPU), then a few unmeasured changes.
  const expected = browserName === 'firefox' ? 'simd' : (process.env.IMMICH_ENGINE_BACKEND ?? 'webgpu');
  for (let warm = 0; warm < 40 && (await preview.getAttribute('data-backend')) !== expected; warm++) {
    const frames = Number(await preview.getAttribute('data-frames'));
    await change(warm % 2 ? 0.05 : 0);
    await expect.poll(async () => Number(await preview.getAttribute('data-frames')), { timeout: 120_000 }).toBeGreaterThan(frames);
    await page.waitForTimeout(1000);
  }
  for (const value of [0.05, 0]) {
    const frames = Number(await preview.getAttribute('data-frames'));
    await change(value);
    await expect.poll(async () => Number(await preview.getAttribute('data-frames')), { timeout: 120_000 }).toBeGreaterThan(frames);
    await page.waitForTimeout(2000);
  }

  const results = [];
  for (const value of CHANGES) {
    const sent = requests.length;
    const { at, wall } = await change(value);
    await expect
      .poll(() => page.evaluate(() => performance.getEntriesByName('darkroom:preview:painted').length), { timeout: 120_000 })
      .toBeGreaterThan(0);
    // Whatever else the change sets off (the 1:1 view after its pause) is caught in the next 3 s.
    await page.waitForTimeout(3000);
    const marks: Mark[] = await page.evaluate(
      (start) =>
        performance
          .getEntriesByType('mark')
          .filter((entry) => entry.startTime >= start)
          .map((entry) => ({
            name: entry.name,
            at: Math.round(entry.startTime - start),
            detail: ((entry as PerformanceMark).detail as Record<string, unknown> | null) ?? null,
          })),
      at,
    );
    const first = (name: string) => marks.find((m) => m.name === name)?.at ?? null;
    results.push({
      value,
      painted: first('darkroom:preview:painted'),
      marks: marks.map((m) => `${m.at} ${m.name}${m.detail ? ' ' + JSON.stringify(m.detail) : ''}`),
      requests: requests.slice(sent).map((r) => `${r.at - wall} ${r.url}`),
    });
  }
  const painted = results.map((r) => r.painted ?? Number.NaN).toSorted((a, b) => a - b);
  const screen = await preview.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return `${innerWidth}x${innerHeight}@${devicePixelRatio} preview=${Math.round(rect.width)}x${Math.round(rect.height)}`;
  });
  console.log(
    `LATENCY ${browserName} ${screen} backend=${await preview.getAttribute('data-backend')} median=${painted[Math.floor(painted.length / 2)]} ms ` +
      `all=${painted.join(',')}\n${JSON.stringify(results, null, 1)}`,
  );
  for (const result of results) {
    expect(result.painted).not.toBeNull();
  }

  // A drag with the mouse, as a person makes one: about 60 moves a second for 1.5 s. For each input,
  // the lag is the time until a frame whose render began after it is painted.
  await exposure.evaluate((input: HTMLInputElement) => {
    const inputs: number[] = [];
    (globalThis as unknown as { inputs: number[] }).inputs = inputs;
    input.addEventListener('input', () => inputs.push(performance.now()));
    performance.clearMarks();
  });
  await exposure.scrollIntoViewIfNeeded();
  const box = (await exposure.boundingBox())!;
  console.log(`SLIDER ${JSON.stringify(box)}`);
  const y = box.y + box.height / 2;
  const from = box.x + box.width / 2;
  await page.mouse.move(from, y);
  await page.mouse.down();
  for (let step = 1; step <= 90; step++) {
    await page.mouse.move(from + (box.width / 3) * Math.sin((step / 90) * Math.PI), y);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(4000);
  const drag = await page.evaluate(() => {
    const inputs = (globalThis as unknown as { inputs: number[] }).inputs;
    const marks = performance.getEntriesByType('mark');
    const at = (name: string) => marks.filter((m) => m.name === name).map((m) => m.startTime);
    const renders = at('darkroom:preview:render');
    const painted = at('darkroom:preview:painted');
    const sizes = marks
      .filter((m) => m.name === 'darkroom:preview:render')
      .map((m) => ((m as PerformanceMark).detail as { maxEdge: number }).maxEdge);
    const lags = inputs.map((input) => {
      const render = renders.find((r) => r >= input);
      const paint = render === undefined ? undefined : painted.find((p) => p >= render);
      return paint === undefined ? Number.NaN : paint - input;
    });
    const sorted = lags.toSorted((a, b) => a - b);
    const lastInput = inputs.at(-1) ?? 0;
    return {
      inputs: inputs.length,
      frames: painted.filter((p) => p >= (inputs[0] ?? 0)).length,
      lagMedian: Math.round(sorted[Math.floor(sorted.length / 2)]),
      lagP90: Math.round(sorted[Math.floor(sorted.length * 0.9)]),
      lagMax: Math.round(sorted.at(-1) ?? Number.NaN),
      settled: Math.round((painted.at(-1) ?? Number.NaN) - lastInput),
      sizes: [...new Set(sizes)],
      loupeRenders: at('darkroom:loupe:render').length,
      engineRenders: at('engine:render').length,
    };
  });
  console.log(`DRAG ${browserName} ${JSON.stringify(drag)}`);
});
