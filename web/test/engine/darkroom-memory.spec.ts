// Immich fork: memory against photos opened in one page, walking the filmstrip through 30 camera raws
// with the real engine, in the engine config's memory projects (with MEMORY set). After each photo's
// first frame it prints the page's JS heap after a forced GC (Chromium; Firefox exposes none) and the
// physical footprint of all the browser's processes, which holds the engine's WebAssembly memory
// (neither browser exposes that on its own). It measures; it asserts only that each photo drew, and,
// with MEMORY_LIMIT_MB, that the last photos' memory is within that of the first's.
// Needs the bundle and originals/{d3200.nef,gh5.rw2,canon.cr2} in the fixtures directory.
import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const fixtures = process.env.IMMICH_ENGINE_FIXTURES || join(homedir(), '.cache', 'immich-engine-fixtures');
const RAWS = ['d3200.nef', 'gh5.rw2', 'canon.cr2'];
const PHOTOS = Number(process.env.MEMORY_PHOTOS ?? 30);

/** The ids of the processes whose command line matches `pattern`. */
const processes = (pattern: RegExp) =>
  execFileSync('ps', ['-axo', 'pid=,command='])
    .toString()
    .split('\n')
    .filter((line) => pattern.test(line))
    .map((line) => line.trim().split(/\s+/, 1)[0]);

/**
The physical footprint, MB, of these processes together, as `top` gives it: compressed memory
included, which resident memory (`ps`) leaves out on macOS.
*/
const footprintMB = (pids: string[]) => {
  if (pids.length === 0) {
    return 0;
  }
  const units: Record<string, number> = { B: 1 / 1_048_576, K: 1 / 1024, M: 1, G: 1024 };
  const out = execFileSync('top', ['-l', '1', '-s', '0', '-stats', 'pid,mem', ...pids.flatMap((pid) => ['-pid', pid])]);
  let total = 0;
  for (const line of out.toString().split('\n')) {
    const match = /^\s*(\d+)\s+([\d.]+)([BKMG])/.exec(line);
    if (match && pids.includes(match[1])) {
      total += Number(match[2]) * units[match[3]];
    }
  }
  return Math.round(total);
};

test('memory against photos opened in one page', async ({ page, data, api, app, browserName }) => {
  test.setTimeout(PHOTOS * 120_000);
  const bytes = RAWS.map((name) => new Uint8Array(readFileSync(join(fixtures, 'originals', name))));
  const photos = Array.from({ length: PHOTOS }, (_, index) => {
    const name = `IMG_${String(index + 1).padStart(4, '0')}.${RAWS[index % RAWS.length].split('.', 2)[1].toUpperCase()}`;
    return factory.asset({
      originalFileName: name,
      originalPath: `/photos/2026/06/20/${name}`,
      fileCreatedAt: new Date(Date.UTC(2026, 5, 20, 8, 0, index)).toISOString(),
    });
  });
  data.addAssets(photos);
  api.on({
    downloadAsset: ({ params }) => {
      const index = photos.findIndex((photo) => photo.id === params.id);
      return { body: bytes[Math.max(0, index) % bytes.length], contentType: 'application/octet-stream' };
    },
  });

  // The browser Playwright started, all of its processes: page, GPU and the browser itself.
  const browserMB = () =>
    footprintMB(processes(browserName === 'chromium' ? /ms-playwright.*chrom/i : /ms-playwright.*firefox/i));
  const heapMB = () =>
    page.evaluate(async () => {
      const gc = (globalThis as { gc?: () => void }).gc;
      gc?.();
      await new Promise((resolve) => setTimeout(resolve, 1000));
      gc?.();
      const memory = (performance as { memory?: { usedJSHeapSize: number } }).memory;
      return memory ? Math.round(memory.usedJSHeapSize / 1_048_576) : null;
    });

  await page.goto(Route.viewAsset({ id: photos[0].id }));
  await app.viewer.waitForAsset(photos[0]);
  await page.keyboard.press('e');
  await expect(page.getByTestId('darkroom')).toHaveAttribute('data-ready', 'true');

  const rows: { photo: number; heap: number | null; process: number }[] = [];
  console.log(`[memory] ${browserName}: photo\tJS heap MB\tbrowser footprint MB`);
  for (const [index, photo] of photos.entries()) {
    if (index > 0) {
      await page.keyboard.press('ArrowRight');
    }
    const preview = page.locator(`[data-testid="darkroom-preview"][data-asset="${photo.id}"]`);
    await expect
      .poll(async () => Number((await preview.getAttribute('data-frames')) ?? 0), { timeout: 300_000 })
      .toBeGreaterThan(0);
    const row = { photo: index + 1, heap: await heapMB(), process: browserMB() };
    rows.push(row);
    console.log(`[memory] ${browserName}: ${row.photo}\t${row.heap ?? '-'}\t${row.process}`);
  }

  const limit = Number(process.env.MEMORY_LIMIT_MB ?? NaN);
  if (Number.isFinite(limit)) {
    const early = Math.max(...rows.slice(0, 3).map((row) => row.process));
    const late = Math.max(...rows.slice(-3).map((row) => row.process));
    expect(late - early, `page memory grew from ${early} MB to ${late} MB`).toBeLessThanOrEqual(limit);
  }
});
