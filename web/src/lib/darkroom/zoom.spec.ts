import {
  CLICK_MS,
  FIT,
  MAX_ZOOM,
  PRESS_SLOP,
  REGION_APRON,
  fitZoom,
  framePoint,
  panned,
  placement,
  pressKind,
  stepped,
  toggled,
  viewRegion,
  zoomedTo,
} from '#lib/darkroom/zoom.ts';

// Fit is 0.25 device pixels a frame pixel: the frame's height fills the stage.
const stage = { width: 2000, height: 1000 };
const frame = { width: 6000, height: 4000 };

describe('zoom', () => {
  it('fits the frame by its tighter side', () => {
    expect(fitZoom(stage, frame)).toBe(0.25);
    expect(placement(FIT, stage, frame)).toEqual({ left: 250, top: 0, width: 1500, height: 1000 });
  });

  it('a click goes from fit to 100% at the clicked point, and back to fit', () => {
    // 500 device pixels right of centre at fit is 2000 frame pixels right of the frame's centre.
    const zoomed = toggled(FIT, { x: 1500, y: 500 }, stage, frame);
    expect(zoomed.zoom).toBe(1);
    expect(zoomed.centre.x).toBeCloseTo(5000 / 6000);
    expect(zoomed.centre.y).toBe(0.5);
    expect(toggled(zoomed, { x: 0, y: 0 }, stage, frame)).toBe(FIT);
  });

  it("keeps the view inside the frame: a click near a corner centres as near it as the frame's edges allow", () => {
    const zoomed = toggled(FIT, { x: 1990, y: 10 }, stage, frame);
    // At 100% the stage shows 2000 x 1000 frame pixels, so the centre is at least half that from an edge.
    expect(zoomed.centre.x).toBeCloseTo((6000 - 1000) / 6000);
    expect(zoomed.centre.y).toBeCloseTo(500 / 4000);
  });

  it('zooms about the pointer: the frame point under it stays there', () => {
    const at = { x: 1500, y: 700 };
    const view = { zoom: 1, centre: { x: 0.5, y: 0.5 } };
    const under = framePoint(view, at, stage, frame);

    const zoomed = zoomedTo(view, 2, at, stage, frame);

    expect(zoomed.zoom).toBe(2);
    const after = framePoint(zoomed, at, stage, frame);
    expect(after.x).toBeCloseTo(under.x);
    expect(after.y).toBeCloseTo(under.y);
  });

  it('never zooms past MAX_ZOOM, and at or below fit is fit', () => {
    const at = { x: 1000, y: 500 };
    expect(zoomedTo(FIT, 20, at, stage, frame).zoom).toBe(MAX_ZOOM);
    expect(zoomedTo({ zoom: 1, centre: { x: 0.5, y: 0.5 } }, 0.2, at, stage, frame)).toBe(FIT);
  });

  it('steps through the zoom steps, out to fit and in to the last', () => {
    expect(stepped(FIT, 1, stage, frame).zoom).toBe(0.5);
    expect(stepped({ zoom: 0.5, centre: { x: 0.5, y: 0.5 } }, -1, stage, frame)).toBe(FIT);
    expect(stepped({ zoom: MAX_ZOOM, centre: { x: 0.5, y: 0.5 } }, 1, stage, frame).zoom).toBe(MAX_ZOOM);
  });

  it('a drag moves the frame with the pointer, and does nothing at fit', () => {
    const view = { zoom: 1, centre: { x: 0.5, y: 0.5 } };
    // Dragged 600 device pixels right at 100%: the view now shows what was 600 frame pixels left.
    expect(panned(view, 600, 0, stage, frame).centre.x).toBeCloseTo(0.4);
    expect(panned(FIT, 600, 0, stage, frame)).toBe(FIT);
  });

  it('develops what a zoomed view shows and its apron, in the frame at min(zoom, 1)', () => {
    expect(viewRegion(FIT, stage, frame)).toBeNull();
    // 100%: the stage's 2000 x 1000, and REGION_APRON of that beyond each edge.
    const apron = { x: 2000 * REGION_APRON, y: 1000 * REGION_APRON };
    expect(viewRegion({ zoom: 1, centre: { x: 0.5, y: 0.5 } }, stage, frame)).toEqual({
      region: {
        x: 3000 - 1000 - apron.x,
        y: 2000 - 500 - apron.y,
        width: 2000 + 2 * apron.x,
        height: 1000 + 2 * apron.y,
      },
      scale: 1,
    });
    // 50%: the stage shows 4000 x 2000 frame pixels, developed at half scale.
    expect(viewRegion({ zoom: 0.5, centre: { x: 0.5, y: 0.5 } }, stage, frame)).toEqual({
      region: { x: 250, y: 375, width: 2500, height: 1250 },
      scale: 0.5,
    });
    // 200% develops at full size: no more pixels than the frame has.
    expect(viewRegion({ zoom: 2, centre: { x: 0.5, y: 0.5 } }, stage, frame)?.scale).toBe(1);
  });

  it('tells a click, a hold and a drag apart', () => {
    expect(pressKind(CLICK_MS - 1, PRESS_SLOP - 1)).toBe('click');
    expect(pressKind(CLICK_MS, PRESS_SLOP - 1)).toBe('hold');
    expect(pressKind(CLICK_MS - 1, PRESS_SLOP)).toBe('drag');
  });
});
