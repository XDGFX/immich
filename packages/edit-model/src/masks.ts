// The masks part: local adjustments, as Lightroom's (ADR 0003). A mask is a stack of brush, linear
// gradient and radial gradient components, each after the first adding to, subtracting from or
// intersecting what the ones before it select, and it carries one set of local adjustments.
//
// Geometry is in fractions of the turned photograph (engine/request/README.md, "Version 4:
// geometry"): the photo after its orientation, lens corrections and the crop part's quarter turns
// and mirror, before straighten and crop, so a re-crop or straighten leaves a mask on its content.
// mask-frame.ts converts to and from the frame (the cropped output) for the screen and for sync.
// - A point is { x, y }: x a fraction of the turned photograph's width from its left edge, y a
//   fraction of its height from its top edge. Points may lie outside 0–1.
// - A length that must stay round on screen (a brush's radius) is a fraction of the turned
//   photograph's longer edge. A radial gradient's radii are fractions of its width (rx) and height
//   (ry), measured along the ellipse's own axes before `angle` turns it.
// - Angles are degrees, clockwise on screen.
// maskWeight below is the definition of what a mask selects; the engine renders the same function.

export const MASK_OPS = ['add', 'subtract', 'intersect'] as const;
export type MaskOp = (typeof MASK_OPS)[number];
export const MASK_KINDS = ['brush', 'linear', 'radial'] as const;
export type MaskKind = (typeof MASK_KINDS)[number];

export type Pt = { x: number; y: number };

/** A brush's settings, each 0–100 as Lightroom's sliders (size from 0.1). */
export type BrushSettings = { size: number; feather: number; flow: number; density: number };
/** One drag of the brush or the eraser, with the settings it was made with. */
export type Stroke = BrushSettings & { pts: Pt[]; erase: boolean };

type Base = { id: string; op: MaskOp; invert: boolean };
export type BrushComp = Base & { kind: 'brush'; strokes: Stroke[] };
/** Full effect at `a` and behind it, fading to none at `b` and beyond. */
export type LinearComp = Base & { kind: 'linear'; a: Pt; b: Pt };
/** An ellipse about `c`: full effect inside, fading to none at its edge over `feather` % of the radius. */
export type RadialComp = Base & { kind: 'radial'; c: Pt; rx: number; ry: number; angle: number; feather: number };
export type MaskComp = BrushComp | LinearComp | RadialComp;

export type Mask = {
  id: string;
  name: string;
  visible: boolean;
  /** How much of the local adjustments applies, %: 100 is all of them. */
  amount: number;
  comps: MaskComp[];
  /** The local adjustments that have moved, by key (LOCAL_ADJUSTMENTS); a missing key is at its default. */
  adj: Record<string, number>;
};

export type MasksPart = Mask[];

type Range = { min: number; max: number; step: number; default: number };
const range = (min: number, max: number, value = 0, step = 1): Range => ({ min, max, step, default: value });

export const MASK_AMOUNT: Range = range(0, 100, 100);

/** The brush's and the eraser's sliders. */
export const BRUSH_FIELDS = {
  size: range(0.1, 100, 20, 0.1),
  feather: range(0, 100, 60),
  flow: range(0, 100, 100),
  density: range(0, 100, 100),
} as const satisfies Record<keyof BrushSettings, Range>;

export const defaultBrush = (): BrushSettings => ({
  size: BRUSH_FIELDS.size.default,
  feather: BRUSH_FIELDS.feather.default,
  flow: BRUSH_FIELDS.flow.default,
  density: BRUSH_FIELDS.density.default,
});

export const RADIAL_FEATHER: Range = range(0, 100, 50);

/** A brush of size 100 has a radius of this fraction of the turned photograph's longer edge. */
export const BRUSH_FULL_RADIUS = 0.25;

/** A brush's radius as a fraction of the turned photograph's longer edge. */
export const brushRadius = (size: number) => (size / 100) * BRUSH_FULL_RADIUS;
/** The size of a brush whose radius is this fraction of the turned photograph's longer edge. */
export const brushSize = (radius: number) => (radius / BRUSH_FULL_RADIUS) * 100;

/**
 * A mask's local adjustments in Lightroom's groups, with Lightroom's ranges. Each is added to the
 * photo's own setting of the same name where there is one, weighted by the mask.
 */
export const LOCAL_GROUPS = {
  light: {
    exposure: range(-4, 4, 0, 0.01),
    contrast: range(-100, 100),
    highlights: range(-100, 100),
    shadows: range(-100, 100),
    whites: range(-100, 100),
    blacks: range(-100, 100),
  },
  colour: {
    temp: range(-100, 100),
    tint: range(-100, 100),
    hue: range(-180, 180),
    saturation: range(-100, 100),
    /** Lightroom's colour swatch: a hue in degrees, and how much of it. */
    colourHue: range(0, 360),
    colourSat: range(0, 100),
  },
  effects: {
    texture: range(-100, 100),
    clarity: range(-100, 100),
    dehaze: range(-100, 100),
  },
  detail: {
    sharpness: range(-100, 100),
    noise: range(-100, 100),
    moire: range(-100, 100),
    defringe: range(-100, 100),
  },
} as const satisfies Record<string, Record<string, Range>>;

export type LocalGroup = keyof typeof LOCAL_GROUPS;
export const LOCAL_GROUP_NAMES = Object.keys(LOCAL_GROUPS) as LocalGroup[];

export const LOCAL_ADJUSTMENTS: Record<string, Range> = Object.assign({}, ...Object.values(LOCAL_GROUPS));
export const LOCAL_KEYS = Object.keys(LOCAL_ADJUSTMENTS);

/** The colour swatch's hue names a colour, not an amount: Amount does not scale it. */
const UNSCALED = new Set(['colourHue']);

/** A local adjustment's value on a mask; a key that has not moved is at its default. */
export const localValue = (mask: Pick<Mask, 'adj'>, key: string) => mask.adj[key] ?? LOCAL_ADJUSTMENTS[key].default;

/**
 * The local adjustments a mask applies where its weight is 1: each moved one scaled by Amount. A
 * mask at Amount 0 applies none.
 */
export const effectiveAdjustments = (mask: Pick<Mask, 'adj' | 'amount'>): Record<string, number> => {
  const scale = mask.amount / 100;
  const effective: Record<string, number> = {};
  for (const key of LOCAL_KEYS) {
    const value = localValue(mask, key);
    if (value === LOCAL_ADJUSTMENTS[key].default) {
      continue;
    }
    const scaled = UNSCALED.has(key) ? value : Number((value * scale).toPrecision(12));
    if (scaled !== LOCAL_ADJUSTMENTS[key].default) {
      effective[key] = scaled;
    }
  }
  if (!effective.colourSat) {
    delete effective.colourHue;
  }
  return effective;
};

/** Whether any of a mask's sliders has moved: from then on, drawing into it no longer raises the overlay. */
export const isDeveloped = (mask: Pick<Mask, 'adj' | 'amount'>) =>
  mask.amount !== MASK_AMOUNT.default ||
  LOCAL_KEYS.some((key) => localValue(mask, key) !== LOCAL_ADJUSTMENTS[key].default);

export const newMask = ({ id, name }: { id: string; name: string }): Mask => ({
  id,
  name,
  visible: true,
  amount: MASK_AMOUNT.default,
  comps: [],
  adj: {},
});

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Masks copied whole, sharing nothing with the source. syncMasks (mask-frame.ts) is the copy sync makes. */
export const copyMasks = (masks: readonly Mask[]): Mask[] => clone(masks) as Mask[];

/** A copy of a mask under new ids; `ids` gives one for the mask, then one per component. */
export const duplicateMask = (mask: Mask, { name, ids }: { name: string; ids: () => string }): Mask => {
  const copy = clone(mask);
  copy.id = ids();
  copy.name = name;
  for (const comp of copy.comps) {
    comp.id = ids();
  }
  return copy;
};

/** The first component of a mask has nothing to subtract from or intersect: it always adds. */
export const settleOps = (comps: MaskComp[]): MaskComp[] =>
  comps.map((comp, index) => (index === 0 && comp.op !== 'add' ? { ...comp, op: 'add' } : comp));

/** The next operation a component's mark cycles to. */
export const nextOp = (op: MaskOp): MaskOp => MASK_OPS[(MASK_OPS.indexOf(op) + 1) % MASK_OPS.length];

/**
 * The mask selecting exactly what it did not: by De Morgan over maskWeight's three operations. The
 * first component is inverted; after it, an added one intersects inverted, a subtracted one is
 * added as it is, and an intersected one is added inverted. A mask with no component stays empty.
 */
export const invertMask = (mask: Mask): Mask => ({
  ...mask,
  comps: mask.comps.map((comp, index): MaskComp => {
    if (index === 0 || comp.op === 'add') {
      return { ...comp, op: index === 0 ? 'add' : 'intersect', invert: !comp.invert };
    }
    return comp.op === 'subtract' ? { ...comp, op: 'add' } : { ...comp, op: 'add', invert: !comp.invert };
  }),
});

/** Where a component's pin sits on the photo. */
export const pinOf = (comp: MaskComp): Pt | null => {
  if (comp.kind === 'linear') {
    return { x: (comp.a.x + comp.b.x) / 2, y: (comp.a.y + comp.b.y) / 2 };
  }
  if (comp.kind === 'radial') {
    return comp.c;
  }
  return comp.strokes.find((stroke) => stroke.pts.length > 0)?.pts[0] ?? null;
};

/** Positions are kept to five places: a hundredth of a pixel on a 100-megapixel photo's long edge. */
export const roundPt = ({ x, y }: Pt): Pt => ({ x: Math.round(x * 1e5) / 1e5, y: Math.round(y * 1e5) / 1e5 });

// What a mask selects. The functions below are the definition the overlay follows and the engine
// renders: `size` is the turned photograph's size in pixels at whatever scale is being rendered, and
// (x, y) a pixel position in it.

export type PhotoSize = { width: number; height: number };

const smoothstep = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/**
 * A stroke's path through its points in pixels: from the first point, a quadratic curve with each
 * inner point as its control, ending midway to the next point (the last curve ends on the last
 * point), flattened to line segments no longer than `step` pixels. One point is a dot, two a line.
 */
export const strokePath = (pts: readonly Pt[], { width, height }: PhotoSize, step = 2): Pt[] => {
  const px = pts.map((point) => ({ x: point.x * width, y: point.y * height }));
  if (px.length <= 2) {
    return px;
  }
  const mid = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const path: Pt[] = [px[0]];
  let from = px[0];
  for (let index = 1; index < px.length - 1; index++) {
    const control = px[index];
    const to = index === px.length - 2 ? px[index + 1] : mid(control, px[index + 1]);
    const length = Math.hypot(control.x - from.x, control.y - from.y) + Math.hypot(to.x - control.x, to.y - control.y);
    const pieces = Math.max(1, Math.ceil(length / step));
    for (let piece = 1; piece <= pieces; piece++) {
      const t = piece / pieces;
      const u = 1 - t;
      path.push({
        x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
        y: u * u * from.y + 2 * u * t * control.y + t * t * to.y,
      });
    }
    from = to;
  }
  return path;
};

const distanceToPath = (path: readonly Pt[], x: number, y: number) => {
  if (path.length === 1) {
    return Math.hypot(x - path[0].x, y - path[0].y);
  }
  let best = Infinity;
  for (let index = 1; index < path.length; index++) {
    const a = path[index - 1];
    const b = path[index];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / lengthSquared));
    best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
  }
  return best;
};

/**
 * How much one stroke lays down at a pixel, 0–1, before flow and density: 1 within the brush's hard
 * core (its radius less the feathered share) of the path, falling by a smoothstep to 0 at the radius.
 * The distance is to the whole path, so a stroke that crosses itself lays down no more there.
 */
export const strokeCoverage = (stroke: Stroke, size: PhotoSize, x: number, y: number, path?: readonly Pt[]) => {
  if (stroke.pts.length === 0) {
    return 0;
  }
  const radius = brushRadius(stroke.size) * Math.max(size.width, size.height);
  const core = radius * (1 - stroke.feather / 100);
  const distance = distanceToPath(path ?? strokePath(stroke.pts, size), x, y);
  if (distance <= core) {
    return 1;
  }
  return distance >= radius ? 0 : 1 - smoothstep((distance - core) / (radius - core));
};

/**
 * A brush value after one more stroke. A painting stroke moves it towards its density by flow ×
 * coverage and never lowers it; an erasing stroke moves it towards 1 − density and never raises it.
 */
export const applyStroke = (value: number, stroke: Pick<Stroke, 'flow' | 'density' | 'erase'>, coverage: number) => {
  const rate = (stroke.flow / 100) * coverage;
  const density = stroke.density / 100;
  if (stroke.erase) {
    const floor = 1 - density;
    return value > floor ? value - (value - floor) * rate : value;
  }
  return value < density ? value + (density - value) * rate : value;
};

/** A component's own weight at a pixel, 0–1, before its `invert` and its operation. */
export const shapeWeight = (comp: MaskComp, size: PhotoSize, x: number, y: number): number => {
  switch (comp.kind) {
    case 'brush': {
      let value = 0;
      for (const stroke of comp.strokes) {
        value = applyStroke(value, stroke, strokeCoverage(stroke, size, x, y));
      }
      return value;
    }
    case 'linear': {
      const ax = comp.a.x * size.width;
      const ay = comp.a.y * size.height;
      const dx = comp.b.x * size.width - ax;
      const dy = comp.b.y * size.height - ay;
      const lengthSquared = dx * dx + dy * dy;
      if (lengthSquared === 0) {
        return 0;
      }
      return 1 - smoothstep(((x - ax) * dx + (y - ay) * dy) / lengthSquared);
    }
    case 'radial': {
      const rx = comp.rx * size.width;
      const ry = comp.ry * size.height;
      if (rx <= 0 || ry <= 0) {
        return 0;
      }
      const angle = (comp.angle * Math.PI) / 180;
      const dx = x - comp.c.x * size.width;
      const dy = y - comp.c.y * size.height;
      const u = (dx * Math.cos(angle) + dy * Math.sin(angle)) / rx;
      const v = (-dx * Math.sin(angle) + dy * Math.cos(angle)) / ry;
      const distance = Math.hypot(u, v);
      const core = 1 - comp.feather / 100;
      if (distance <= core) {
        return 1;
      }
      return distance >= 1 ? 0 : 1 - smoothstep((distance - core) / (1 - core));
    }
  }
};

/** What is selected so far and one more component's weight, combined by its operation. */
export const combine = (selected: number, weight: number, op: MaskOp) => {
  switch (op) {
    case 'add': {
      return selected + weight - selected * weight;
    }
    case 'subtract': {
      return selected * (1 - weight);
    }
    case 'intersect': {
      return selected * weight;
    }
  }
};

/**
 * How much of a mask's local adjustments a pixel takes, 0–1: its components in order, each inverted
 * if it says so and then combined by its operation, the first always adding. A hidden mask's weight
 * is still what it would select; whether it renders is `visible`.
 */
export const maskWeight = (mask: Pick<Mask, 'comps'>, size: PhotoSize, x: number, y: number) => {
  let selected = 0;
  for (const [index, comp] of mask.comps.entries()) {
    const own = shapeWeight(comp, size, x, y);
    selected = combine(selected, comp.invert ? 1 - own : own, index === 0 ? 'add' : comp.op);
  }
  return selected;
};
