import { renderRegion } from '#lib/darkroom/region-render.ts';
import type { EngineRegion } from '#lib/engine/engine.ts';
import { newEdit, toEngineRequest } from '@immich/edit-model';

const request = toEngineRequest(newEdit({ id: 'e', name: 'n' }));
const FRAME = { width: 400, height: 200 };

/** A canvas of the given size, its left half red and its right half blue. */
const halves = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#f00';
  context.fillRect(0, 0, width / 2, height);
  context.fillStyle = '#00f';
  context.fillRect(width / 2, 0, width / 2, height);
  return canvas;
};

/** An engine whose region renders fail with `regionError`; whole renders draw `halves` at maxEdge. */
const engine = (regionError: unknown) => {
  const wholeEdges: number[] = [];
  return {
    wholeEdges,
    render: (
      _session: unknown,
      _image: unknown,
      _request: object,
      options?: { region?: EngineRegion; maxEdge?: number },
    ) => {
      if (options?.region) {
        return Promise.reject(regionError);
      }
      wholeEdges.push(options!.maxEdge!);
      const width = options!.maxEdge!;
      const height = width / 2;
      return Promise.resolve({
        canvas: halves(width, height),
        pixels: new Uint8ClampedArray(width * height * 4),
        width,
        height,
        backend: 'webgpu' as const,
      });
    },
    frameSize: () => FRAME,
  };
};

describe('renderRegion', () => {
  it("passes on when the engine will have built the region's grids", async () => {
    const built = Promise.resolve();
    const stand = engine(Object.assign(new Error('grids'), { wholeFrame: true, ready: built }));

    const result = await renderRegion(stand, null, null, request, { x: 0, y: 0, width: 4, height: 4 }, 100);

    expect(result.scaled).toBe(true);
    expect(result.ready).toBe(built);
  });

  it('draws a region a grid stage cannot pass alone from the whole frame at the fallback edge, scaled up', async () => {
    const stand = engine(Object.assign(new Error('grids'), { wholeFrame: true }));
    const region = { x: 300, y: 50, width: 40, height: 20 };

    const result = await renderRegion(stand, null, null, request, region, 100);

    expect(stand.wholeEdges).toEqual([100]);
    expect(result.scaled).toBe(true);
    expect([result.width, result.height, result.canvas.width, result.canvas.height]).toEqual([40, 20, 40, 20]);
    // The region lies in the frame's right half: blue.
    expect([...result.pixels.slice(0, 4)]).toEqual([0, 0, 255, 255]);
  });

  it("finds a region of the frame at a scale in the whole frame by that scale's size", async () => {
    const stand = engine(Object.assign(new Error('grids'), { wholeFrame: true }));
    // At half scale the frame is 200 x 100: x 90 to 110 straddles its middle, red then blue.
    const result = await renderRegion(stand, null, null, request, { x: 90, y: 25, width: 20, height: 10 }, 100, 0.5);

    const at = (x: number) => [...result.pixels.slice((5 * 20 + x) * 4, (5 * 20 + x) * 4 + 4)];
    expect(at(2)).toEqual([255, 0, 0, 255]);
    expect(at(17)).toEqual([0, 0, 255, 255]);
  });

  it('passes on any other failure', async () => {
    const stand = engine(new Error('lost the device'));

    await expect(renderRegion(stand, null, null, request, { x: 0, y: 0, width: 4, height: 4 }, 100)).rejects.toThrow(
      'lost the device',
    );
    expect(stand.wholeEdges).toEqual([]);
  });
});
