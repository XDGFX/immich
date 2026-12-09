import {
  FIT_RESOLUTION,
  FRAME_BUDGET_MS,
  INTERACTIVE_EDGE,
  PreviewRenderer,
  fitEdge,
} from '#lib/darkroom/preview-renderer.ts';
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

describe('fitEdge', () => {
  it("settles at FIT_RESOLUTION of the stage's long edge in device pixels", () => {
    expect(fitEdge(1967, 1246, 2)).toBe(Math.round(1967 * 2 * FIT_RESOLUTION));
    expect(fitEdge(800, 1200, 1)).toBe(Math.round(1200 * FIT_RESOLUTION));
  });
});

describe('PreviewRenderer', () => {
  it('draws a drag at the interactive edge, halves it only after three slow frames in a row, and returns to full on release', async () => {
    const slow = FRAME_BUDGET_MS + 30;
    const { renderer, edges, resolutions } = withFrameTimes(slow, slow, slow, slow, 10);

    for (let frame = 0; frame < 4; frame++) {
      await renderer.request(request, true);
    }
    await renderer.request(request, false);

    expect(edges).toEqual([INTERACTIVE_EDGE, INTERACTIVE_EDGE, INTERACTIVE_EDGE, INTERACTIVE_EDGE / 2, FULL_EDGE]);
    expect(resolutions).toEqual(['reduced', 'reduced', 'reduced', 'reduced', 'full']);
  });

  it('does not halve for slow frames that are not in a row', async () => {
    const slow = FRAME_BUDGET_MS + 30,
      quick = FRAME_BUDGET_MS - 10;
    const { renderer, edges } = withFrameTimes(slow, slow, quick, slow, slow, quick);

    for (let frame = 0; frame < 6; frame++) {
      await renderer.request(request, true);
    }

    expect(edges.every((edge) => edge === INTERACTIVE_EDGE)).toBe(true);
  });

  it('never steps back up within a drag once it has halved, and starts the next drag whole', async () => {
    const slow = FRAME_BUDGET_MS + 30,
      quick = 5;
    const { renderer, edges } = withFrameTimes(slow, slow, slow, quick, quick, quick, quick);

    for (let frame = 0; frame < 5; frame++) {
      await renderer.request(request, true);
    }
    await renderer.request(request, false);
    await renderer.request(request, true);

    expect(edges).toEqual([
      INTERACTIVE_EDGE,
      INTERACTIVE_EDGE,
      INTERACTIVE_EDGE,
      INTERACTIVE_EDGE / 2,
      INTERACTIVE_EDGE / 2,
      FULL_EDGE,
      INTERACTIVE_EDGE,
    ]);
  });

  it('stays at the interactive edge while dragging when frames keep to their budget', async () => {
    const { renderer, edges } = withFrameTimes(FRAME_BUDGET_MS - 10, FRAME_BUDGET_MS - 10);

    await renderer.request(request, true);
    await renderer.request(request, true);

    expect(edges).toEqual([INTERACTIVE_EDGE, INTERACTIVE_EDGE]);
  });

  it('draws a drag at full resolution on a screen smaller than the interactive edge', async () => {
    const edges: number[] = [];
    const renderer = new PreviewRenderer({
      render: (_, maxEdge) => {
        edges.push(maxEdge);
        return Promise.resolve(maxEdge);
      },
      fullEdge: () => 1200,
      onFrame: () => {},
      now: () => 0,
    });

    await renderer.request(request, true);

    expect(edges).toEqual([1200]);
  });

  it("tells the render whether its frame is a drag's, so a drag's frame can skip its scope sample", async () => {
    const dragging: boolean[] = [];
    const renderer = new PreviewRenderer<number>({
      render: (_, maxEdge, drag) => {
        dragging.push(drag);
        return Promise.resolve(maxEdge);
      },
      fullEdge: () => 3000,
      onFrame: () => {},
    });
    await renderer.request(request, true);
    await renderer.request(request, false);
    expect(dragging).toEqual([true, false]);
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
