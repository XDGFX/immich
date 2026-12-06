import { describe, expect, it } from 'vitest';
import {
  constrain,
  corners,
  edgesInRange,
  edgesOf,
  fitsInRotated,
  frameOf,
  frameRule,
  frameSize,
  isUncropped,
  largestFrame,
  limit,
  MIN_SIDE,
  mirrorFrame,
  move,
  ratioOf,
  resize,
  straighten,
  turned,
  turnFrame,
  withinPolygon,
  type Frame,
} from './crop.js';
import { defaultParts } from './edit.js';

const close = (actual: Record<string, number>, expected: Record<string, number>) => {
  for (const [key, value] of Object.entries(expected)) {
    expect(actual[key], key).toBeCloseTo(value, 6);
  }
};

const whole: Frame = { cx: 0.5, cy: 0.5, w: 1, h: 1, angle: 0 };

describe('a crop part as a frame', () => {
  // The engine's reference crops (engine/request/geometry.test.mjs on the engine branch): Lightroom's
  // numbers on a sensor, the camera's clockwise quarter turns, and the centre and size in
  // turned-photograph pixels that immich-raw's importer gives. Reading the numbers as edges fails them.
  const turnedCorner = (turns: number, x: number, y: number) =>
    [
      [x, y],
      [1 - y, x],
      [1 - x, 1 - y],
      [y, 1 - x],
    ][turns];
  const LIGHTROOM = [
    {
      lr: { left: 0.1, top: 0.2, right: 0.8, bottom: 0.9, angle: 10 },
      turns: 0,
      sensor: [6000, 4000],
      raw: { cx: 2700, cy: 2200, w: 4622.4074601186785, h: 2028.139362233075 },
    },
    {
      lr: { left: 0.08, top: 0.0766, right: 0.93, bottom: 0.95, angle: -3.56 },
      turns: 1,
      sensor: [6000, 4000],
      raw: { cx: 1946.8000000000002, cy: 3030, w: 3803.536600320503, h: 4873.227912792749 },
    },
    {
      lr: { left: 0.3, top: 0.1, right: 0.6, bottom: 0.85, angle: 25 },
      turns: 2,
      sensor: [5184, 3888],
      raw: { cx: 2851.2000000000003, cy: 2041.2, w: 2641.844721635278, h: 1985.537586339735 },
    },
  ];

  it("reads Lightroom's numbers as two opposite corners, as the engine does, and writes them back", () => {
    for (const { lr, turns, sensor, raw } of LIGHTROOM) {
      const [W, H] = turns % 2 ? [sensor[1], sensor[0]] : sensor;
      const [left, top] = turnedCorner(turns, lr.left, lr.top);
      const [right, bottom] = turnedCorner(turns, lr.right, lr.bottom);
      const crop = { ...defaultParts().crop, left, top, right, bottom, angle: lr.angle };

      const frame = frameOf(crop, W / H);
      expect(frame.cx * W).toBeCloseTo(raw.cx, 6);
      expect(frame.cy * H).toBeCloseTo(raw.cy, 6);
      expect(frame.w * W).toBeCloseTo(raw.w, 6);
      expect(frame.h * H).toBeCloseTo(raw.h, 6);
      expect(frameSize(crop, W, H)).toEqual({ width: Math.round(raw.w), height: Math.round(raw.h) });
      // Either diagonal states the same frame, so writing it back (to six places) gives the same frame.
      const back = frameOf({ ...crop, ...edgesOf(frame, W / H) }, W / H);
      for (const key of ['cx', 'cy', 'w', 'h', 'angle'] as const) {
        expect(back[key], key).toBeCloseTo(frame[key], 5);
      }
      const points = corners(frame, W / H);
      for (const [x, y] of [
        [left, top],
        [right, bottom],
      ]) {
        expect(points.some((point) => Math.abs(point.x - x) < 1e-6 && Math.abs(point.y - y) < 1e-6)).toBe(true);
      }
    }
  });

  it('turns the rectangle clockwise about its centre for a positive angle, in pixel space', () => {
    // A centred square on a square photograph, turned 45°: its top-left corner swings up to the top
    // middle, half its diagonal (0.25√2) above the centre.
    const [topLeft, topRight] = corners({ cx: 0.5, cy: 0.5, w: 0.5, h: 0.5, angle: 45 }, 1);

    close(topLeft, { x: 0.5, y: 0.5 - 0.25 * Math.SQRT2 });
    close(topRight, { x: 0.5 + 0.25 * Math.SQRT2, y: 0.5 });
  });

  it("works in pixels: a 90° turn of a 2:1 photograph's centred half-height square stays square", () => {
    // w is a fraction of the width, so a pixel square on a 2:1 photograph has w = h / 2.
    const square = { cx: 0.5, cy: 0.5, w: 0.25, h: 0.5, angle: 45 };
    const [topLeft, topRight, bottomRight] = corners(square, 2);
    const side = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      Math.hypot((a.x - b.x) * 2, a.y - b.y);

    expect(side(topLeft, topRight)).toBeCloseTo(0.5, 9);
    expect(side(topRight, bottomRight)).toBeCloseTo(0.5, 9);
  });

  it('gives the frame size the engine renders, half rounding up', () => {
    const crop = { ...defaultParts().crop, left: 0, top: 0.25, right: 0.5, bottom: 0.75 };
    expect(frameSize(crop, 1001, 800)).toEqual({ width: 501, height: 400 });
  });

  it('is uncropped only at every default', () => {
    expect(isUncropped(defaultParts().crop)).toBe(true);
    expect(isUncropped({ ...defaultParts().crop, mirror: true })).toBe(false);
    expect(isUncropped({ ...defaultParts().crop, quarterTurns: 1 })).toBe(false);
  });
});

describe('largestFrame', () => {
  it('at 0° in the photograph’s own ratio is the whole photograph', () => {
    close(largestFrame(1.5, 0, 1.5), whole);
  });

  it('at 0° in a square on a 3:2 photograph is the full height', () => {
    close(largestFrame(1, 0, 1.5), { cx: 0.5, cy: 0.5, w: 1 / 1.5, h: 1 });
  });

  it('at 45° on a square photograph is the inscribed square, side 1/√2', () => {
    close(largestFrame(1, 45, 1), { w: Math.SQRT1_2, h: Math.SQRT1_2 });
  });

  it.each([
    [1.5, 7, 1.5],
    [0.8, -12, 1.5],
    [16 / 9, 30, 0.75],
  ])('keeps ratio %s at %s° on aspect %s, as large as fits', (ratio, angle, aspect) => {
    const frame = largestFrame(ratio, angle, aspect);

    expect(ratioOf(frame, aspect)).toBeCloseTo(ratio, 9);
    expect(fitsInRotated(frame, aspect)).toBe(true);
    expect(fitsInRotated({ ...frame, w: frame.w * 1.001, h: frame.h * 1.001 }, aspect)).toBe(false);
  });
});

describe('straighten', () => {
  const keep = frameRule({ keepInFrame: true, aspect: 1.5 });
  const free = frameRule({ keepInFrame: false, aspect: 1.5 });

  it('with "Keep photo in frame" shrinks the frame inward, centred, in its ratio, until no corner is empty', () => {
    const frame = straighten(whole, 10, keep);

    expect(frame.w).toBeLessThan(1);
    expect(frame.h).toBeLessThan(1);
    close(frame, { cx: 0.5, cy: 0.5, angle: 10 });
    expect(ratioOf(frame, 1.5)).toBeCloseTo(1.5, 9);
    expect(fitsInRotated(frame, 1.5)).toBe(true);
    // As large as fits: the same as the largest frame of that ratio at that angle.
    close(frame, { w: largestFrame(1.5, 10, 1.5).w, h: largestFrame(1.5, 10, 1.5).h });
  });

  it('grows back when the angle returns, as it straightens from where it began', () => {
    close(straighten(whole, 0, keep), whole);
  });

  it('without it shrinks only as far as the part can hold its corners, so empty corners may show', () => {
    // Turned anticlockwise, the stored corners (top left, bottom right) are the frame's left and right
    // extremes, so only its width is held; turned clockwise they are its top and bottom.
    const frame = straighten(whole, -10, free);
    const kept = straighten(whole, -10, keep);

    close(frame, { cx: 0.5, cy: 0.5, angle: -10 });
    expect(edgesInRange(frame, 1.5)).toBe(true);
    expect(frame.w).toBeGreaterThan(kept.w);
    expect(fitsInRotated(frame, 1.5)).toBe(false);
  });

  it('stops at Lightroom’s ±45°', () => {
    expect(straighten(whole, 60, free).angle).toBe(45);
    expect(straighten(whole, -60, free).angle).toBe(-45);
  });
});

describe('dragging the frame', () => {
  const half: Frame = { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5, angle: 0 };

  it('moves one edge and leaves the opposite one', () => {
    // On a 2:1 photograph, 0.1 photograph heights is 0.05 of the width.
    close(edgesOf(resize(half, 2, 'e', 0.1, 0, null), 2), { left: 0.25, right: 0.8, top: 0.25, bottom: 0.75 });
  });

  it('with a ratio, resizes the other side about its middle', () => {
    const frame = resize(half, 1, 'e', 0.1, 0, 1);

    close(edgesOf(frame, 1), { left: 0.25, right: 0.85, top: 0.2, bottom: 0.8 });
    expect(ratioOf(frame, 1)).toBeCloseTo(1, 9);
  });

  it('keeps the opposite corner where it was, at an angle too', () => {
    const tilted = { ...half, angle: 20 };
    const before = corners(tilted, 1.5);
    const after = corners(resize(tilted, 1.5, 'se', 0.05, 0.02, null), 1.5);

    close(after[0], before[0]);
    expect(after[2].x).not.toBeCloseTo(before[2].x, 3);
  });

  it('never goes below the smallest side', () => {
    const frame = resize(half, 1, 'w', 5, 0, null);

    expect(frame.w).toBeCloseTo(MIN_SIDE, 9);
  });

  it('moves along the frame’s own axes', () => {
    // Turned 90° clockwise would be past ±45°, so check a 45° frame: right along it is down-right on the photo.
    const moved = move({ ...half, angle: 45 }, 1, 0.1, 0);

    close(moved, { cx: 0.5 + 0.1 * Math.SQRT1_2, cy: 0.5 + 0.1 * Math.SQRT1_2 });
  });

  it('stops a drag at the edge of the photograph', () => {
    const rule = frameRule({ keepInFrame: true, aspect: 1 });
    const kept = limit((t) => resize(half, 1, 'e', t, 0, null), rule);

    close(edgesOf(kept, 1), { left: 0.25, right: 1, top: 0.25, bottom: 0.75 });
  });

  it('shrinks a frame that has left the photograph back onto it, about its centre', () => {
    const rule = frameRule({ keepInFrame: true, aspect: 1 });
    const kept = constrain({ ...half, cx: 0.8 }, rule);

    close(kept, { cx: 0.8, cy: 0.5, w: 0.4, h: 0.4 });
  });
});

describe('frameRule', () => {
  it('refuses a frame smaller than the smallest side', () => {
    const rule = frameRule({ keepInFrame: false, aspect: 1 });

    expect(rule({ ...whole, w: MIN_SIDE / 2 })).toBe(false);
    expect(rule({ ...whole, w: MIN_SIDE })).toBe(true);
  });

  it('asks the lens-corrected area, when given, whether a corner has pixels', () => {
    const rule = frameRule({ keepInFrame: true, aspect: 1, hasPixels: ({ x }) => x <= 0.9 });

    expect(rule(whole)).toBe(false);
    expect(rule({ ...whole, cx: 0.45, w: 0.9 })).toBe(true);
  });

  it("keeps a frame inside the polygon a lens correction leaves, its edge included", () => {
    // The corrected photograph has lost a twentieth at each side and its corners.
    const hasPixels = withinPolygon([
      [0.1, 0.05],
      [0.9, 0.05],
      [0.95, 0.1],
      [0.95, 0.9],
      [0.9, 0.95],
      [0.1, 0.95],
      [0.05, 0.9],
      [0.05, 0.1],
    ]);
    const rule = frameRule({ keepInFrame: true, aspect: 1, hasPixels });

    expect(rule(whole)).toBe(false);
    // Its corners sit on the cut corners' edges.
    expect(rule({ ...whole, w: 0.85, h: 0.85 })).toBe(true);
    expect(rule({ ...whole, w: 0.87, h: 0.87 })).toBe(false);
    expect(frameRule({ keepInFrame: false, aspect: 1, hasPixels })(whole)).toBe(true);
  });
});

describe('turns and mirror', () => {
  it('turns a frame with the photograph: the left half becomes the top half', () => {
    expect(turnFrame({ cx: 0.25, cy: 0.5, w: 0.5, h: 1, angle: 5 })).toEqual({
      cx: 0.5,
      cy: 0.25,
      w: 1,
      h: 0.5,
      angle: 5,
    });
  });

  it('is back where it began after four turns', () => {
    const frame = { cx: 0.3, cy: 0.6, w: 0.2, h: 0.4, angle: -7 };

    close(turnFrame(turnFrame(turnFrame(turnFrame(frame)))), frame);
  });

  it('mirrors a frame left to right and reverses its tilt', () => {
    expect(mirrorFrame({ cx: 0.3, cy: 0.6, w: 0.2, h: 0.4, angle: -7 })).toEqual({
      cx: 0.7,
      cy: 0.6,
      w: 0.2,
      h: 0.4,
      angle: 7,
    });
  });

  it('counts a clockwise turn as one more, or one fewer once mirrored (turns come first)', () => {
    expect(turned({ quarterTurns: 0, mirror: false }, true)).toEqual({ quarterTurns: 1, mirror: false });
    expect(turned({ quarterTurns: 0, mirror: false }, false)).toEqual({ quarterTurns: 3, mirror: false });
    expect(turned({ quarterTurns: 0, mirror: true }, true)).toEqual({ quarterTurns: 3, mirror: true });
    expect(turned({ quarterTurns: 3, mirror: true }, false)).toEqual({ quarterTurns: 0, mirror: true });
  });
});
