import { describe, expect, it } from 'vitest';
import {
  constrain,
  corners,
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
  it('reads the edges as the rectangle before it turns, and writes them back', () => {
    const crop = { ...defaultParts().crop, left: 0.1, top: 0.2, right: 0.7, bottom: 0.9, angle: -3.5 };

    close(frameOf(crop), { cx: 0.4, cy: 0.55, w: 0.6, h: 0.7, angle: -3.5 });
    close(edgesOf(frameOf(crop)), { left: 0.1, top: 0.2, right: 0.7, bottom: 0.9, angle: -3.5 });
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
    expect(frameSize({ left: 0, top: 0.25, right: 0.5, bottom: 0.75 }, 1001, 800)).toEqual({ width: 501, height: 400 });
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
    const edges = edgesOf(frame);

    expect(edges.left).toBeGreaterThan(0);
    expect(edges.top).toBeGreaterThan(0);
    expect(edges.right).toBeLessThan(1);
    expect(edges.bottom).toBeLessThan(1);
    close(frame, { cx: 0.5, cy: 0.5, angle: 10 });
    expect(ratioOf(frame, 1.5)).toBeCloseTo(1.5, 9);
    expect(fitsInRotated(frame, 1.5)).toBe(true);
    // As large as fits: the same as the largest frame of that ratio at that angle.
    close(frame, { w: largestFrame(1.5, 10, 1.5).w, h: largestFrame(1.5, 10, 1.5).h });
  });

  it('grows back when the angle returns, as it straightens from where it began', () => {
    close(straighten(whole, 0, keep), whole);
  });

  it('without it keeps the frame, whose corners then leave the photograph', () => {
    const frame = straighten(whole, 10, free);

    expect(frame).toEqual({ ...whole, angle: 10 });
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
    close(edgesOf(resize(half, 2, 'e', 0.1, 0, null)), { left: 0.25, right: 0.8, top: 0.25, bottom: 0.75 });
  });

  it('with a ratio, resizes the other side about its middle', () => {
    const frame = resize(half, 1, 'e', 0.1, 0, 1);

    close(edgesOf(frame), { left: 0.25, right: 0.85, top: 0.2, bottom: 0.8 });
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

    close(edgesOf(kept), { left: 0.25, right: 1, top: 0.25, bottom: 0.75 });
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
