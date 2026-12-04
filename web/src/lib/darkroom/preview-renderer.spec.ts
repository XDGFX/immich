import { FRAME_BUDGET_MS, PreviewRenderer } from '#lib/darkroom/preview-renderer.ts';
import { newEdit, toEngineRequest } from '@immich/edit-model';

const FULL_EDGE = 2000;
const request = toEngineRequest(newEdit({ id: 'e', name: 'n' }));

/** A renderer whose frames take the given times, on a clock it advances itself. */
const withFrameTimes = (...times: number[]) => {
  let clock = 0;
  const edges: number[] = [];
  const resolutions: string[] = [];
  const renderer = new PreviewRenderer({
    render: (_, maxEdge) => {
      edges.push(maxEdge);
      clock += times.shift() ?? 1;
      return Promise.resolve(maxEdge);
    },
    fullEdge: () => FULL_EDGE,
    onFrame: (_, resolution) => {
      resolutions.push(resolution);
    },
    now: () => clock,
  });
  return { renderer, edges, resolutions };
};

describe('PreviewRenderer', () => {
  it('drops to half resolution while dragging once a frame misses its budget, and returns to full on release', async () => {
    const { renderer, edges, resolutions } = withFrameTimes(FRAME_BUDGET_MS + 30, FRAME_BUDGET_MS + 30, 10);

    await renderer.request(request, true);
    await renderer.request(request, true);
    await renderer.request(request, false);

    expect(edges).toEqual([FULL_EDGE, FULL_EDGE / 2, FULL_EDGE]);
    expect(resolutions).toEqual(['full', 'reduced', 'full']);
  });

  it('stays at full resolution while dragging when frames keep to their budget', async () => {
    const { renderer, edges } = withFrameTimes(FRAME_BUDGET_MS - 10, FRAME_BUDGET_MS - 10);

    await renderer.request(request, true);
    await renderer.request(request, true);

    expect(edges).toEqual([FULL_EDGE, FULL_EDGE]);
  });

  it('renders only the latest request when several arrive during a frame', async () => {
    let finish!: () => void;
    const seen: number[] = [];
    const renderer = new PreviewRenderer({
      render: (next) => {
        seen.push(next.light.exposure);
        return seen.length === 1 ? new Promise<void>((resolve) => (finish = resolve)) : Promise.resolve();
      },
      fullEdge: () => FULL_EDGE,
      onFrame: () => {},
    });
    const at = (exposure: number) => ({ ...request, light: { ...request.light, exposure } });

    const first = renderer.request(at(1), false);
    void renderer.request(at(2), false);
    const last = renderer.request(at(3), false);
    finish();
    await Promise.all([first, last]);

    expect(seen).toEqual([1, 3]);
  });
});
