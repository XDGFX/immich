import { describe, expect, it } from 'vitest';
import {
  frameSize,
  frameToPhoto,
  mirrorMasks,
  photoSizeFor,
  photoToFrame,
  syncMasks,
  turnMasks,
  WHOLE_PHOTO,
  type CropGeometry,
  type PhotoFrame,
} from './mask-frame.js';
import { brushRadius, newMask, type Mask, type MaskComp } from './masks.js';

const crop = (over: Partial<CropGeometry> = {}): CropGeometry => ({ ...WHOLE_PHOTO, ...over });
const close = (actual: { x: number; y: number }, x: number, y: number) => {
  expect(actual.x).toBeCloseTo(x, 6);
  expect(actual.y).toBeCloseTo(y, 6);
};

/**
 * The crop whose frame has this centre, size and angle: its corners are the centre plus and minus
 * the half-diagonal turned by the angle.
 */
const cropOfFrame = (
  { cx, cy, w, h, angle }: { cx: number; cy: number; w: number; h: number; angle: number },
  photo: { width: number; height: number },
): CropGeometry => {
  const turn = (angle * Math.PI) / 180;
  const dx = (w / 2) * Math.cos(turn) - (h / 2) * Math.sin(turn);
  const dy = (w / 2) * Math.sin(turn) + (h / 2) * Math.cos(turn);
  return crop({
    angle,
    left: (cx - dx) / photo.width,
    top: (cy - dy) / photo.height,
    right: (cx + dx) / photo.width,
    bottom: (cy + dy) / photo.height,
  });
};

/** A 3000 × 2000 photograph cropped to a 1000 × 1000 frame about its centre, straightened by 30°. */
const STRAIGHTENED: PhotoFrame = {
  photo: { width: 3000, height: 2000 },
  crop: cropOfFrame({ cx: 1500, cy: 1000, w: 1000, h: 1000, angle: 30 }, { width: 3000, height: 2000 }),
};

/** A Lightroom corner, which is the sensor's, after `turns` clockwise quarter turns. */
const turnedCorner = (turns: number, x: number, y: number) =>
  [
    [x, y],
    [1 - y, x],
    [1 - x, 1 - y],
    [y, 1 - x],
  ][turns];

/**
 * engine/request/geometry.test.mjs's reference crops: a Lightroom crop, the camera's quarter turns,
 * the sensor's size, and the frame's centre and size in turned-photograph pixels. The engine's
 * `cropFrame` and this module must give the same frame.
 */
const REFERENCE = [
  {
    lr: { left: 0.1, top: 0.2, right: 0.8, bottom: 0.9, angle: 10 },
    turns: 0,
    sensor: [6000, 4000],
    frame: { cx: 2700, cy: 2200, w: 4622.407_460_118_678_5, h: 2028.139_362_233_075 },
  },
  {
    lr: { left: 0.08, top: 0.0766, right: 0.93, bottom: 0.95, angle: -3.56 },
    turns: 1,
    sensor: [6000, 4000],
    frame: { cx: 1946.800_000_000_000_2, cy: 3030, w: 3803.536_600_320_503, h: 4873.227_912_792_749 },
  },
  {
    lr: { left: 0.3, top: 0.1, right: 0.6, bottom: 0.85, angle: 25 },
    turns: 2,
    sensor: [5184, 3888],
    frame: { cx: 2851.200_000_000_000_3, cy: 2041.2, w: 2641.844_721_635_278, h: 1985.537_586_339_735 },
  },
];

describe("the frame a crop cuts, by the engine's reference numbers", () => {
  it.each(REFERENCE)('a crop of $turns quarter turns at $lr.angle°', ({ lr, turns, sensor, frame }) => {
    const photo = turns % 2 === 1 ? { width: sensor[1], height: sensor[0] } : { width: sensor[0], height: sensor[1] };
    const [left, top] = turnedCorner(turns, lr.left, lr.top);
    const [right, bottom] = turnedCorner(turns, lr.right, lr.bottom);
    const cut = { photo, crop: crop({ left, top, right, bottom, angle: lr.angle }) };

    expect(frameSize(cut).width).toBeCloseTo(frame.w, 6);
    expect(frameSize(cut).height).toBeCloseTo(frame.h, 6);
    const centre = frameToPhoto(cut, { x: 0.5, y: 0.5 });
    expect(centre.x * photo.width).toBeCloseTo(frame.cx, 6);
    expect(centre.y * photo.height).toBeCloseTo(frame.cy, 6);

    // The crop's two corners are two of the frame's corners.
    const corners = [
      [0, 0],
      [1, 1],
      [1, 0],
      [0, 1],
    ].map(([x, y]) => frameToPhoto(cut, { x, y }));
    for (const [x, y] of [
      [left, top],
      [right, bottom],
    ]) {
      expect(corners.some((corner) => Math.abs(corner.x - x) < 1e-9 && Math.abs(corner.y - y) < 1e-9)).toBe(true);
    }

    // A screen that shows the frame can find the photograph's size back from it.
    const found = photoSizeFor(cut.crop, frameSize(cut));
    expect(found.width).toBeCloseTo(photo.width, 6);
    expect(found.height).toBeCloseTo(photo.height, 6);
  });

  it('a positive angle turns the frame clockwise over the photograph: its top edge runs down to the right', () => {
    const cut = {
      photo: { width: 1000, height: 1000 },
      crop: crop({ left: 0.2, top: 0.2, right: 0.8, bottom: 0.8, angle: 10 }),
    };
    const from = frameToPhoto(cut, { x: 0, y: 0 });
    const to = frameToPhoto(cut, { x: 1, y: 0 });

    expect(to.x).toBeGreaterThan(from.x);
    expect(to.y).toBeGreaterThan(from.y);
  });

  it('with an angle the box is not (right − left) wide: the corners are corners, not edges', () => {
    const cut = {
      photo: { width: 3000, height: 2000 },
      crop: crop({ left: 1 / 3, right: 2 / 3, top: 0.25, bottom: 0.75, angle: 30 }),
    };

    // The corner-to-corner vector (1000, 1000) px in a frame turned 30°: 1000·(cos 30° ± sin 30°).
    expect(frameSize(cut).width).toBeCloseTo(1366.025_403_8, 6);
    expect(frameSize(cut).height).toBeCloseTo(366.025_403_8, 6);
  });
});

describe('the frame and the turned photograph', () => {
  it('are the same without a crop', () => {
    const whole = { photo: { width: 3000, height: 2000 }, crop: crop() };

    close(frameToPhoto(whole, { x: 0.2, y: 0.7 }), 0.2, 0.7);
    close(photoToFrame(whole, { x: 0.2, y: 0.7 }), 0.2, 0.7);
    expect(frameSize(whole)).toEqual({ width: 3000, height: 2000 });
  });

  it("place a frame point by the contract's formula: crop centre, then the offset turned by the angle", () => {
    // The frame's right-middle is 500 px from the centre (1500, 1000), turned 30° clockwise:
    // (1500 + 500·cos 30°, 1000 + 500·sin 30°) = (1933.0127, 1250).
    close(frameToPhoto(STRAIGHTENED, { x: 1, y: 0.5 }), 1933.0127 / 3000, 1250 / 2000);
    // Its bottom-middle: (1500 − 500·sin 30°, 1000 + 500·cos 30°) = (1250, 1433.0127).
    close(frameToPhoto(STRAIGHTENED, { x: 0.5, y: 1 }), 1250 / 3000, 1433.0127 / 2000);
    close(frameToPhoto(STRAIGHTENED, { x: 0.5, y: 0.5 }), 0.5, 0.5);
    expect(frameSize(STRAIGHTENED).width).toBeCloseTo(1000, 9);
    expect(frameSize(STRAIGHTENED).height).toBeCloseTo(1000, 9);
  });

  it('convert both ways to the same point, off-centre crops and points outside the frame included', () => {
    const offCentre = {
      photo: { width: 4000, height: 3000 },
      crop: crop({ left: 0.1, right: 0.55, top: 0.3, bottom: 0.9, angle: -17 }),
    };
    for (const point of [
      { x: 0, y: 0 },
      { x: 0.37, y: 0.81 },
      { x: 1.2, y: -0.3 },
    ]) {
      const there = frameToPhoto(offCentre, point);
      close(photoToFrame(offCentre, there), point.x, point.y);
    }
  });

  it('with the crop off, the frame is the photograph unturned and unmirrored', () => {
    const turned = { photo: { width: 2000, height: 3000 }, crop: crop({ enabled: false, quarterTurns: 1 }) };
    // A quarter turn clockwise takes the unturned top-left corner to the turned top-right.
    close(frameToPhoto(turned, { x: 0, y: 0 }), 1, 0);
    close(frameToPhoto(turned, { x: 0.2, y: 0.3 }), 0.7, 0.2);
    close(photoToFrame(turned, { x: 0.7, y: 0.2 }), 0.2, 0.3);
    expect(frameSize(turned)).toEqual({ width: 3000, height: 2000 });

    const mirrored = {
      photo: { width: 2000, height: 3000 },
      crop: crop({ enabled: false, quarterTurns: 1, mirror: true }),
    };
    close(frameToPhoto(mirrored, { x: 0.2, y: 0.3 }), 0.3, 0.2);
    close(photoToFrame(mirrored, { x: 0.3, y: 0.2 }), 0.2, 0.3);
  });
});

const brush: MaskComp = {
  id: 'c1',
  kind: 'brush',
  op: 'add',
  invert: false,
  strokes: [
    {
      size: 20,
      feather: 50,
      flow: 100,
      density: 100,
      erase: false,
      pts: [
        { x: 0.5, y: 0.5 },
        { x: 0.75, y: 0.5 },
      ],
    },
  ],
};
const linear: MaskComp = {
  id: 'c2',
  kind: 'linear',
  op: 'subtract',
  invert: false,
  a: { x: 0.5, y: 0 },
  b: { x: 0.5, y: 0.5 },
};
const radial: MaskComp = {
  id: 'c3',
  kind: 'radial',
  op: 'intersect',
  invert: true,
  c: { x: 0.5, y: 0.5 },
  rx: 0.05,
  ry: 0.1,
  angle: 0,
  feather: 40,
};
const masks = (): Mask[] => [
  { ...newMask({ id: 'm1', name: 'Sky' }), amount: 70, adj: { exposure: -0.5 }, comps: [brush, linear, radial] },
];

/** A 4000 × 2000 photograph cropped to its middle 2000 × 2000. */
const SOURCE: PhotoFrame = { photo: { width: 4000, height: 2000 }, crop: crop({ left: 0.25, right: 0.75 }) };

describe('syncMasks', () => {
  it('copies masks whole and shares nothing, the same numbers for the same crop and shape', () => {
    const source = masks();
    const copy = syncMasks(source, SOURCE, { photo: { width: 2000, height: 1000 }, crop: SOURCE.crop });

    expect(copy).toEqual(source);
    expect(copy[0].comps[0]).not.toBe(source[0].comps[0]);
    expect(copy[0].adj).not.toBe(source[0].adj);
  });

  it('lands each component at the same place relative to the frame under another crop and a straighten', () => {
    const [copy] = syncMasks(masks(), SOURCE, STRAIGHTENED);
    const [stroked, gradient, ellipse] = copy.comps as [
      Extract<MaskComp, { kind: 'brush' }>,
      Extract<MaskComp, { kind: 'linear' }>,
      Extract<MaskComp, { kind: 'radial' }>,
    ];

    // The source's (0.5, 0.5) is its frame's centre and (0.75, 0.5) its frame's right-middle.
    close(stroked.strokes[0].pts[0], 0.5, 0.5);
    close(stroked.strokes[0].pts[1], 1933.0127 / 3000, 1250 / 2000);
    // The source's (0.5, 0) is its frame's top-middle: 500 px above the target's centre, turned 30°.
    close(gradient.a, (1500 + 250) / 3000, (1000 - 433.0127) / 2000);
    close(gradient.b, 0.5, 0.5);

    // A 200 px brush on a 2000 px frame is a tenth of its longer edge: 100 px on the 1000 px frame.
    expect(brushRadius(stroked.strokes[0].size) * 3000).toBeCloseTo(100, 6);

    // The 200 px circle is a tenth of the frame each way: 100 px each way on the square target frame.
    expect(ellipse.rx * 3000).toBeCloseTo(100, 6);
    expect(ellipse.ry * 2000).toBeCloseTo(100, 6);
    close(ellipse.c, 0.5, 0.5);

    expect(copy).toMatchObject({ id: 'm1', name: 'Sky', amount: 70, adj: { exposure: -0.5 }, visible: true });
    expect(copy.comps.map(({ id, op, invert }) => ({ id, op, invert }))).toEqual([
      { id: 'c1', op: 'add', invert: false },
      { id: 'c2', op: 'subtract', invert: false },
      { id: 'c3', op: 'intersect', invert: true },
    ]);
    expect(stroked.strokes[0]).toMatchObject({ feather: 50, flow: 100, density: 100, erase: false });
    expect(ellipse.feather).toBe(40);
  });

  it('keeps an ellipse to the frame when the target frame is another shape, and turns it with a straighten', () => {
    const wide = [{ ...masks()[0], comps: [{ ...radial, rx: 0.1, ry: 0.05, angle: 0 } as MaskComp] }];
    // 400 × 100 px radii on the 2000 × 2000 source frame: a fifth of its width, a twentieth of its height.
    const flat: PhotoFrame = {
      photo: { width: 2000, height: 1000 },
      crop: cropOfFrame({ cx: 1000, cy: 500, w: 2000, h: 500, angle: 20 }, { width: 2000, height: 1000 }),
    };
    const ellipse = syncMasks(wide, SOURCE, flat)[0].comps[0] as Extract<MaskComp, { kind: 'radial' }>;

    // The target frame is 2000 × 500: a fifth of its width is 400 px, a twentieth of its height 25 px.
    expect(ellipse.rx * 2000).toBeCloseTo(400, 6);
    expect(ellipse.ry * 1000).toBeCloseTo(25, 6);
    expect(ellipse.angle).toBeCloseTo(20, 6);
  });

  it('gives back the source when copied there and back', () => {
    const source = [{ ...masks()[0], comps: [brush, linear, { ...radial, rx: 0.1, ry: 0.05 } as MaskComp] }];
    const there = syncMasks(source, SOURCE, STRAIGHTENED);
    const back = syncMasks(there, STRAIGHTENED, SOURCE);
    const [stroked, gradient, ellipse] = back[0].comps as [
      Extract<MaskComp, { kind: 'brush' }>,
      Extract<MaskComp, { kind: 'linear' }>,
      Extract<MaskComp, { kind: 'radial' }>,
    ];

    close(stroked.strokes[0].pts[1], 0.75, 0.5);
    expect(stroked.strokes[0].size).toBeCloseTo(20, 6);
    close(gradient.a, 0.5, 0);
    expect((there[0].comps[2] as Extract<MaskComp, { kind: 'radial' }>).angle).toBeCloseTo(30, 6);
    expect(ellipse.rx).toBeCloseTo(0.1, 6);
    expect(ellipse.ry).toBeCloseTo(0.05, 6);
    expect(ellipse.angle).toBeCloseTo(0, 6);
  });
});

describe('turning and mirroring the photograph under its masks', () => {
  it('a quarter turn clockwise keeps each component on its content', () => {
    const [turned] = turnMasks(masks(), 1);
    const [stroked, gradient, ellipse] = turned.comps as [
      Extract<MaskComp, { kind: 'brush' }>,
      Extract<MaskComp, { kind: 'linear' }>,
      Extract<MaskComp, { kind: 'radial' }>,
    ];

    expect(stroked.strokes[0].pts).toEqual([
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.75 },
    ]);
    expect(stroked.strokes[0].size).toBe(20);
    expect(gradient).toMatchObject({ a: { x: 1, y: 0.5 }, b: { x: 0.5, y: 0.5 } });
    expect(ellipse).toMatchObject({ rx: 0.1, ry: 0.05, angle: 0 });
    expect(turnMasks(masks(), 4)).toEqual(masks());
    expect(turnMasks(turnMasks(masks(), 1), 3)).toEqual(masks());
  });

  it('a mirror flips left and right and the way an ellipse leans', () => {
    const leaning = [{ ...masks()[0], comps: [{ ...radial, c: { x: 0.2, y: 0.3 }, angle: 25 } as MaskComp, linear] }];
    const [mirrored] = mirrorMasks(leaning);

    expect(mirrored.comps[0]).toMatchObject({ c: { x: 0.8, y: 0.3 }, angle: -25, rx: 0.05, ry: 0.1 });
    expect(mirrored.comps[1]).toMatchObject({ a: { x: 0.5, y: 0 }, b: { x: 0.5, y: 0.5 } });
    expect(mirrorMasks(mirrorMasks(leaning))).toEqual(leaning);
  });
});
