// Immich fork: the point curve as the curve editor handles it. Points are Lightroom's: whole
// numbers 0–255, x strictly increasing, 2 to 32 of them. Every change here keeps a curve the engine
// takes, so the editor can never hold one it refuses.
import { CURVE_MAX, CURVE_MAX_POINTS, CURVE_MIN_POINTS, type Point } from '@immich/edit-model';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const whole = (value: number) => clamp(Math.round(value), 0, CURVE_MAX);

/**
 * The curve through the points as the engine draws it (engine/request/README.md, `curve.point`): a
 * natural cubic spline, held flat left of the first point and right of the last, kept in range.
 */
export const splineThrough = (points: Point[]) => {
  const count = points.length;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  // Second derivatives at the points; a natural spline has none at either end.
  const second = Array.from<number>({ length: count }).fill(0);
  if (count > 2) {
    const upper = Array.from<number>({ length: count }).fill(0);
    const right = Array.from<number>({ length: count }).fill(0);
    for (let index = 1; index < count - 1; index++) {
      const before = xs[index] - xs[index - 1];
      const after = xs[index + 1] - xs[index];
      const slope = 6 * ((ys[index + 1] - ys[index]) / after - (ys[index] - ys[index - 1]) / before);
      const pivot = 2 * (before + after) - before * upper[index - 1];
      upper[index] = after / pivot;
      right[index] = (slope - before * right[index - 1]) / pivot;
    }
    for (let index = count - 2; index > 0; index--) {
      second[index] = right[index] - upper[index] * second[index + 1];
    }
  }
  return (x: number) => {
    if (x <= xs[0]) {
      return ys[0];
    }
    if (x >= xs[count - 1]) {
      return ys[count - 1];
    }
    const index = xs.findLastIndex((knot) => knot <= x);
    const width = xs[index + 1] - xs[index];
    const a = (xs[index + 1] - x) / width;
    const b = (x - xs[index]) / width;
    const y =
      a * ys[index] +
      b * ys[index + 1] +
      (((a * a * a - a) * second[index] + (b * b * b - b) * second[index + 1]) * width * width) / 6;
    return clamp(y, 0, CURVE_MAX);
  };
};

/** The curve as an SVG path over a 0–255 square with y pointing up. */
export const curvePath = (points: Point[], samples = 64) => {
  const curve = splineThrough(points);
  return Array.from({ length: samples + 1 }, (_, index) => {
    const x = (index / samples) * CURVE_MAX;
    return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${(CURVE_MAX - curve(x)).toFixed(1)}`;
  }).join(' ');
};

/** How far a point may move sideways: strictly between its neighbours. */
export const xRange = (points: Point[], index: number) => ({
  min: index === 0 ? 0 : points[index - 1][0] + 1,
  max: index === points.length - 1 ? CURVE_MAX : points[index + 1][0] - 1,
});

/** A point moved to (x, y), held between its neighbours and inside the square. */
export const movePoint = (points: Point[], index: number, x: number, y: number): Point[] => {
  const { min, max } = xRange(points, index);
  return points.map((point, at) => (at === index ? [clamp(Math.round(x), min, max), whole(y)] : point));
};

/**
 * A point added at (x, y): the new curve and where the point sits in it. Null when the curve is
 * full or a point already stands at that x.
 */
export const addPoint = (points: Point[], x: number, y: number): { points: Point[]; index: number } | null => {
  const at = whole(x);
  if (points.length >= CURVE_MAX_POINTS || points.some(([taken]) => taken === at)) {
    return null;
  }
  const index = points.filter(([before]) => before < at).length;
  return { points: [...points.slice(0, index), [at, whole(y)], ...points.slice(index)], index };
};

/** The curve without one point, or null when it is down to the fewest a curve may have. */
export const removePoint = (points: Point[], index: number): Point[] | null =>
  points.length > CURVE_MIN_POINTS ? points.filter((_, at) => at !== index) : null;

/** Where the keyboard adds a point: on the curve, in the middle of its widest gap. */
export const widestGap = (points: Point[]): { x: number; y: number } => {
  let widest = 0;
  for (let index = 1; index < points.length - 1; index++) {
    if (points[index + 1][0] - points[index][0] > points[widest + 1][0] - points[widest][0]) {
      widest = index;
    }
  }
  const x = Math.round((points[widest][0] + points[widest + 1][0]) / 2);
  return { x, y: Math.round(splineThrough(points)(x)) };
};
