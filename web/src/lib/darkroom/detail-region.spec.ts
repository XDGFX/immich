import { panned, regionAt } from '#lib/darkroom/detail-region.ts';

const frame = { width: 6000, height: 4000 };
const view = { width: 592, height: 380 };

describe('regionAt', () => {
  it("shows the view's own size of the frame, one pixel to one, around the centre", () => {
    expect(regionAt(frame, view, { x: 0.5, y: 0.5 })).toEqual({ x: 2704, y: 1810, width: 592, height: 380 });
  });

  it('stays inside the frame at its edges', () => {
    expect(regionAt(frame, view, { x: 0, y: 0 })).toEqual({ x: 0, y: 0, width: 592, height: 380 });
    expect(regionAt(frame, view, { x: 1, y: 1 })).toEqual({ x: 5408, y: 3620, width: 592, height: 380 });
  });

  it('is the whole frame when the frame is smaller than the view', () => {
    expect(regionAt({ width: 400, height: 300 }, view, { x: 0.2, y: 0.9 })).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 300,
    });
  });

  it('is in whole pixels for a view that is not', () => {
    const region = regionAt(frame, { width: 444.5, height: 285.25 }, { x: 0.3333, y: 0.6667 });

    expect(Object.values(region).every((value) => Number.isSafeInteger(value))).toBe(true);
    expect(region).toMatchObject({ width: 445, height: 285 });
  });
});

describe('panned', () => {
  const region = regionAt(frame, view, { x: 0.5, y: 0.5 });

  it('moves the photo with the pointer: dragging right shows what was to the left', () => {
    const centre = panned(frame, region, 100, -40);

    expect(regionAt(frame, view, centre)).toEqual({ x: 2604, y: 1850, width: 592, height: 380 });
  });

  it('stops at the edge of the frame', () => {
    const centre = panned(frame, region, 9000, 9000);

    expect(regionAt(frame, view, centre)).toMatchObject({ x: 0, y: 0 });
    expect(regionAt(frame, view, panned(frame, region, -9000, -9000))).toMatchObject({ x: 5408, y: 3620 });
  });
});
