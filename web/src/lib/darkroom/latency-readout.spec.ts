import { LatencyReadout, formatLine, type ChangeLine, type Mark } from '#lib/darkroom/latency-readout.ts';

/** A preview render's marks from `at`: framed +2, scene-passed +12, develop +13, developed +43, rendered +45, frame +46, painted +50. */
const render = (at: number, backend = 'webgpu'): Mark[] => [
  { name: 'darkroom:preview:render', at, detail: { maxEdge: 3934 } },
  { name: 'engine:framed', at: at + 2 },
  { name: 'engine:scene-passed', at: at + 12 },
  { name: 'engine:develop', at: at + 13 },
  { name: 'engine:developed', at: at + 43 },
  { name: 'darkroom:preview:rendered', at: at + 45 },
  { name: 'darkroom:preview:frame', at: at + 46, detail: { width: 3934, height: 2492, backend } },
  { name: 'darkroom:preview:painted', at: at + 50 },
];

const read = (marks: Mark[]) => {
  const lines: ChangeLine[] = [];
  const readout = new LatencyReadout((line) => {
    lines.push(line);
  });
  for (const mark of marks) {
    readout.take(mark);
  }
  return { lines, readout };
};

describe('LatencyReadout', () => {
  it("reads a change made at once: input to its frame's paint, and where the frame's time went", () => {
    const { lines } = read([{ name: 'darkroom:input', at: 100 }, { name: 'darkroom:commit', at: 101 }, ...render(103)]);

    expect(lines).toEqual([
      { first: 53, settled: 53, backend: 'webgpu', width: 3934, height: 2492, develop: 30, scene: 10, present: 5 },
    ]);
  });

  it('reads a drag from its first input: the first frame painted, then the one rendered once it was let go', () => {
    const { lines } = read([
      { name: 'darkroom:input', at: 100 },
      ...render(103),
      { name: 'darkroom:input', at: 160 },
      ...render(161),
      { name: 'darkroom:input', at: 220 },
      { name: 'darkroom:commit', at: 230 },
      ...render(240),
    ]);

    expect(lines.map(({ first, settled }) => [first, settled])).toEqual([[53, 190]]);
  });

  it("leaves out the 1:1 view's and a zoomed view's region renders", () => {
    const { lines } = read([
      { name: 'darkroom:input', at: 100 },
      { name: 'darkroom:commit', at: 101 },
      { name: 'engine:framed', at: 102, detail: { region: true } },
      ...render(103),
    ]);

    expect(lines[0].scene).toBe(10);
  });

  it('says how long after the darkroom opened a frame was first developed on the GPU', () => {
    const { readout } = read([{ name: 'darkroom:opened', at: 1000 }, ...render(1200, 'simd'), ...render(4000)]);

    expect(readout.gpuAfter).toBe(4000 + 46 - 1000);
  });

  it('formats a line to paste', () => {
    expect(
      formatLine({
        first: 52.6,
        settled: 120.2,
        backend: 'webgpu',
        width: 10,
        height: 8,
        develop: 30,
        scene: null,
        present: 4,
      }),
    ).toBe('input→first 53 ms, →settled 120 ms · webgpu · 10×8 · develop 30 · present 4');
  });

  it('says a change came before the first frame, instead of an unknown backend and an empty size', () => {
    expect(
      formatLine({
        first: 893,
        settled: 893,
        backend: '?',
        width: 0,
        height: 0,
        develop: null,
        scene: 0,
        present: null,
      }),
    ).toBe('input→first 893 ms, →settled 893 ms · before the first frame');
  });
});
