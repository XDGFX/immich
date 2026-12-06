import { addPoint, curvePath, movePoint, removePoint, splineThrough, widestGap, xRange } from '#lib/darkroom/curve.ts';
import { CURVE_MAX, CURVE_MAX_POINTS, type Point } from '@immich/edit-model';

const straight: Point[] = [
  [0, 0],
  [CURVE_MAX, CURVE_MAX],
];
const three: Point[] = [
  [0, 0],
  [100, 100],
  [255, 255],
];

describe('splineThrough', () => {
  it('passes through every point exactly', () => {
    const points: Point[] = [
      [0, 20],
      [64, 40],
      [128, 150],
      [255, 236],
    ];
    const curve = splineThrough(points);

    expect(points.map(([x]) => curve(x))).toEqual(points.map(([, y]) => y));
  });

  it('leaves a straight curve straight', () => {
    expect([0, 77, 200, CURVE_MAX].map((x) => splineThrough(straight)(x))).toEqual([0, 77, 200, CURVE_MAX]);
  });

  it('is a natural cubic spline between the points', () => {
    // By hand for (0,0), (100,100), (200,0): the middle's second derivative is −0.03, so the curve
    // at 50 is 50 + 0.375 × 0.03 × 100² ÷ 6 = 68.75.
    const curve = splineThrough([
      [0, 0],
      [100, 100],
      [200, 0],
    ]);

    expect(curve(50)).toBeCloseTo(68.75, 10);
    expect(curve(150)).toBeCloseTo(68.75, 10);
  });

  it('is held flat left of the first point and right of the last', () => {
    const curve = splineThrough([
      [40, 50],
      [200, 180],
    ]);

    expect([0, 39, 201, CURVE_MAX].map((x) => curve(x))).toEqual([50, 50, 180, 180]);
  });

  it('lets a curve fall: an inverted curve inverts', () => {
    const curve = splineThrough([
      [0, CURVE_MAX],
      [CURVE_MAX, 0],
    ]);

    expect(curve(100)).toBeCloseTo(155, 10);
  });

  it('stays inside the square where the spline would overshoot it', () => {
    const curve = splineThrough([
      [0, 0],
      [10, 250],
      [20, CURVE_MAX],
      [CURVE_MAX, CURVE_MAX],
    ]);
    const values = Array.from({ length: CURVE_MAX + 1 }, (_, x) => curve(x));

    expect(Math.max(...values)).toBe(CURVE_MAX);
    expect(Math.min(...values)).toBe(0);
  });
});

describe('moving, adding and removing points', () => {
  it('holds a moved point strictly between its neighbours, and inside the square', () => {
    expect(xRange(three, 1)).toEqual({ min: 1, max: 254 });
    expect(movePoint(three, 1, 300, 400)[1]).toEqual([254, CURVE_MAX]);
    expect(movePoint(three, 1, -5, -5)[1]).toEqual([1, 0]);
    expect(movePoint(three, 0, 180, 30)[0]).toEqual([99, 30]);
    expect(movePoint(three, 2, 20, 30)[2]).toEqual([101, 30]);
  });

  it('moves a point to whole numbers, anywhere up or down, and leaves the others alone', () => {
    const moved = movePoint(three, 1, 120.4, 30.6);

    expect(moved).toEqual([
      [0, 0],
      [120, 31],
      [255, 255],
    ]);
    expect(three[1]).toEqual([100, 100]);
  });

  it('adds a point in order and says where it went', () => {
    expect(addPoint(three, 180.2, 40.7)).toEqual({
      points: [
        [0, 0],
        [100, 100],
        [180, 41],
        [255, 255],
      ],
      index: 2,
    });
  });

  it('adds no point where one already stands, nor to a full curve', () => {
    const full = Array.from({ length: CURVE_MAX_POINTS }, (_, index): Point => [index * 8, index * 8]);

    expect(addPoint(three, 100, 10)).toBeNull();
    expect(addPoint(full, 3, 3)).toBeNull();
  });

  it('removes a point, but never one of the last two', () => {
    expect(removePoint(three, 1)).toEqual(straight);
    expect(removePoint(straight, 0)).toBeNull();
  });

  it('finds the middle of the widest gap, on the curve, for a point added from the keyboard', () => {
    expect(widestGap(straight)).toEqual({ x: 128, y: 128 });
    expect(widestGap(three)).toEqual({ x: 178, y: 178 });
  });
});

describe('curvePath', () => {
  it('draws from the first point to the last with y pointing up', () => {
    const path = curvePath(straight, 4);

    expect(path).toBe('M0.0 255.0 L63.8 191.3 L127.5 127.5 L191.3 63.8 L255.0 0.0');
  });
});
