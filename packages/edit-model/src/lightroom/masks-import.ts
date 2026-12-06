// Lightroom's local corrections as our masks. Started from immich-raw's `packages/xmp/src/masks.ts`
// (see NOTICE.md beside this file) and rewritten onto this package's mask type and flags.
//
// Two layouts:
// - `crs:MaskGroupBasedCorrections` (Lightroom Classic 11 on): one entry per mask with its sliders
//   and `crs:CorrectionMasks`, the components in order. Each has a MaskBlendMode (0 add, 1 subtract,
//   2 intersect), MaskInverted and MaskValue. A brush is a Mask/Aggregate of Mask/Paint strokes.
// - Process 2012 (Lightroom 4–10): `GradientBasedCorrections`, `CircularGradientBasedCorrections`
//   and `PaintBasedCorrections`, one shape per correction, optionally refined with brush strokes
//   and a correction-wide `CorrectionRangeMask`.
//
// Lightroom's positions are fractions of the image in the sensor's orientation, before its EXIF
// orientation (engine/request/README.md, "Version 4: geometry"; immich-raw's reading). Ours are
// fractions of the turned photograph, so each mask is read as Lightroom wrote it and then turned
// and mirrored by the original's orientation. A brush's Radius is a fraction of the longer edge, as
// ours is. Range components are dropped and AI selections leave a mask empty with its sliders kept;
// each is flagged.

import { mirrorMasks, turnMasks } from '../mask-frame.js';
import { limitPassed } from '../mask-limits.js';
import { UNRENDERED_LOCALS } from '../masks-request.js';
import {
  brushSize,
  LOCAL_ADJUSTMENTS,
  MASK_AMOUNT,
  RADIAL_FEATHER,
  type BrushComp,
  type Mask,
  type MaskComp,
  type MaskOp,
  type PhotoSize,
  type Stroke,
} from '../masks.js';
import type { CrsSettings, XmpStruct, XmpValue } from './crs.js';
import type { ImportFlag } from './import.js';

export const MASK_CONTAINERS = [
  'MaskGroupBasedCorrections',
  'GradientBasedCorrections',
  'CircularGradientBasedCorrections',
  'PaintBasedCorrections',
] as const;
export type MaskContainer = (typeof MASK_CONTAINERS)[number];

/** What a dropped range component selected by. */
export type RangeKind = 'colour' | 'luminance' | 'depth' | 'unknown';

export type MasksImportContext = {
  /** The turned photograph's size (only its shape matters): a turned radial gradient needs it. */
  photo?: PhotoSize | null;
  /**
   * The EXIF orientation (1–8) that takes the sensor's image to the turned photograph: the
   * original's own, with any turns the edit's crop adds. Without it the image is taken as upright.
   */
  orientation?: number | null;
};

/** An EXIF orientation as clockwise quarter turns, then a mirror left to right. */
export const ORIENTATION_TURNS: Record<number, { turns: number; mirror: boolean }> = {
  1: { turns: 0, mirror: false },
  2: { turns: 0, mirror: true },
  3: { turns: 2, mirror: false },
  4: { turns: 2, mirror: true },
  5: { turns: 1, mirror: true },
  6: { turns: 1, mirror: false },
  7: { turns: 3, mirror: true },
  8: { turns: 3, mirror: false },
};

export type MasksImport = { masks: Mask[]; flags: ImportFlag[] };

/**
 * `crs:Local*` slider → [our local adjustment, factor]. Lightroom stores the ±100 sliders divided
 * by 100, Exposure divided by 4 and Hue divided by 180; the colour swatch's hue is in degrees.
 */
export const LOCAL_ROWS: Record<string, [string, number]> = {
  LocalTemperature: ['temp', 100],
  LocalTint: ['tint', 100],
  LocalExposure2012: ['exposure', 4],
  LocalContrast2012: ['contrast', 100],
  LocalHighlights2012: ['highlights', 100],
  LocalShadows2012: ['shadows', 100],
  LocalWhites2012: ['whites', 100],
  LocalBlacks2012: ['blacks', 100],
  LocalTexture: ['texture', 100],
  LocalClarity2012: ['clarity', 100],
  LocalDehaze: ['dehaze', 100],
  LocalHue: ['hue', 180],
  LocalSaturation: ['saturation', 100],
  LocalSharpness: ['sharpness', 100],
  LocalLuminanceNoise: ['noise', 100],
  LocalMoire: ['moire', 100],
  LocalDefringe: ['defringe', 100],
  LocalToningHue: ['colourHue', 1],
  LocalToningSaturation: ['colourSat', 100],
};

/** Process 2010 sliders: Lightroom writes them beside the 2012 ones, which win. */
const LEGACY_LOCALS = new Set(['LocalExposure', 'LocalBrightness', 'LocalContrast', 'LocalClarity']);
/** Local sliders we have no counterpart for whose untouched value is not 0. */
const LOCAL_NEUTRAL: Record<string, number> = { LocalCurveRefineSaturation: 100 };
/** A mask's own point curves (Lightroom 13 on). */
const LOCAL_CURVES = new Set(['MainCurve', 'RedCurve', 'GreenCurve', 'BlueCurve']);

/**
 * Brush CenterWeight → Lightroom's Feather slider. Lightroom Classic 15 wrote 0.035858, 0.16214 and
 * 0.501304 for Feather 80, 50 and 20 (immich-raw's measurements); the ends are assumed and the rest
 * is interpolated.
 */
export const BRUSH_FEATHER_BY_CENTER_WEIGHT: [number, number][] = [
  [0, 100],
  [0.035_858, 80],
  [0.162_14, 50],
  [0.501_304, 20],
  [1, 0],
];

const DEFAULT_NAMES: Record<MaskContainer, string> = {
  MaskGroupBasedCorrections: 'Mask',
  GradientBasedCorrections: 'Linear gradient',
  CircularGradientBasedCorrections: 'Radial gradient',
  PaintBasedCorrections: 'Brush',
};

const ID_PREFIX: Record<MaskContainer, string> = {
  MaskGroupBasedCorrections: 'lr-mask',
  GradientBasedCorrections: 'lr-linear',
  CircularGradientBasedCorrections: 'lr-radial',
  PaintBasedCorrections: 'lr-brush',
};

/** A per-dab radius change bigger than this share starts a new stroke (pen pressure). */
const RADIUS_STEP = 0.1;

const isStruct = (value: XmpValue | undefined): value is XmpStruct =>
  value !== undefined && typeof value === 'object' && !Array.isArray(value);
const items = (value: XmpValue | undefined): XmpValue[] => (Array.isArray(value) ? value : []);
const text = (value: XmpValue | undefined) => (typeof value === 'string' ? value.trim() : undefined);
const toNumber = (raw: string | undefined) =>
  raw === undefined || raw === '' ? Number.NaN : Number(raw.replace(/^\+/, ''));
const number = (struct: XmpStruct, key: string, fallback = Number.NaN) => {
  const value = toNumber(text(struct[key]));
  return Number.isFinite(value) ? value : fallback;
};
const flagOf = (struct: XmpStruct, key: string) => {
  const raw = text(struct[key])?.toLowerCase();
  if (raw === 'true' || raw === '1') {
    return true;
  }
  return raw === 'false' || raw === '0' ? false : undefined;
};
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** Lightroom writes six places; products of them are tidied to that. */
const tidy = (value: number) => Math.round(value * 1e6) / 1e6;

export const featherFromCenterWeight = (centreWeight: number) => {
  const table = BRUSH_FEATHER_BY_CENTER_WEIGHT;
  const x = clamp(centreWeight, 0, 1);
  for (let index = 1; index < table.length; index++) {
    const [x1, y1] = table[index];
    if (x <= x1) {
      const [x0, y0] = table[index - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return 0;
};

/** Erasing strokes paint mask value 0. */
const isErase = (paint: XmpStruct) => number(paint, 'MaskBlendMode', 0) === 1 || number(paint, 'MaskValue', 1) <= 0;

/**
 * Mask/Paint → strokes. Dabs are "d x y" (or "M x y" with Auto Mask); "r", "h" and "f" change the
 * radius, CenterWeight and flow for the dabs that follow, which starts a new stroke.
 */
const strokesFromPaint = (paint: XmpStruct, erase: boolean): Stroke[] => {
  let radius = number(paint, 'Radius');
  let centreWeight = number(paint, 'CenterWeight');
  let flow = number(paint, 'Flow', 1);
  const density = erase ? 100 : Math.round(clamp(number(paint, 'MaskValue', 1), 0, 1) * 100);
  const feather = () => (Number.isFinite(centreWeight) ? Math.round(featherFromCenterWeight(centreWeight)) : 0);
  const flowPercent = () => Math.round(clamp(flow, 0, 1) * 100);
  const strokes: (Stroke & { radius: number })[] = [];
  let current: (Stroke & { radius: number }) | null = null;
  let last: { x: number; y: number } | null = null;
  for (const item of items(paint.Dabs)) {
    const [command, ...rest] = (text(item) ?? '').split(/\s+/);
    const [a, b] = rest.map(Number);
    if ((command === 'd' || command === 'M') && Number.isFinite(a) && Number.isFinite(b)) {
      if (!(radius > 0)) {
        continue;
      }
      if (!current) {
        // A new stroke after a change starts where the last one ended, so the line stays whole.
        current = {
          erase,
          radius,
          size: tidy(brushSize(radius)),
          feather: feather(),
          flow: flowPercent(),
          density,
          pts: last ? [last] : [],
        };
        strokes.push(current);
      }
      if (last && last.x === a && last.y === b) {
        continue;
      }
      last = { x: a, y: b };
      current.pts.push(last);
    } else if (command === 'r' && a > 0) {
      radius = a;
      if (current && Math.abs(radius - current.radius) > RADIUS_STEP * current.radius) {
        current = null;
      }
    } else if (command === 'h' && Number.isFinite(a)) {
      centreWeight = a;
      if (current && feather() !== current.feather) {
        current = null;
      }
    } else if (command === 'f' && Number.isFinite(a)) {
      flow = a;
      if (current && flowPercent() !== current.flow) {
        current = null;
      }
    }
  }
  return strokes.filter((stroke) => stroke.pts.length > 0).map(({ radius: _radius, ...stroke }) => stroke);
};

const rangeKind = (range: XmpStruct): RangeKind | null => {
  switch (number(range, 'Type', 0)) {
    case 0: {
      return null;
    }
    case 1: {
      return 'colour';
    }
    case 2: {
      return 'luminance';
    }
    case 3: {
      return 'depth';
    }
    default: {
      return 'unknown';
    }
  }
};

/** A component before it has an id and an operation; the conditional keeps each kind's own fields. */
type Shapeless = MaskComp extends infer C ? (C extends MaskComp ? Omit<C, 'id' | 'op' | 'invert'> : never) : never;

type Shape =
  | { comp: Shapeless; outside?: boolean; unsized?: boolean }
  | { range: RangeKind | null }
  | { ai: true }
  | { unknown: string };

/**
 * One shape (not a loose brush stroke), without its operation. `container` decides what Flipped
 * means on a radial: the Process 2012 Radial Filter worked outside the ellipse unless Flipped; in
 * mask groups MaskInverted alone says outside.
 */
const shapeOf = (entry: XmpStruct, what: string, container: MaskContainer, photo: PhotoSize | null): Shape => {
  switch (what) {
    case 'Mask/Gradient': {
      const [fullX, fullY, zeroX, zeroY] = ['FullX', 'FullY', 'ZeroX', 'ZeroY'].map((key) => number(entry, key));
      if (![fullX, fullY, zeroX, zeroY].every((value) => Number.isFinite(value))) {
        return { unknown: 'Mask/Gradient' };
      }
      return { comp: { kind: 'linear', a: { x: fullX, y: fullY }, b: { x: zeroX, y: zeroY } } };
    }
    case 'Mask/CircularGradient': {
      const [left, top, right, bottom] = ['Left', 'Top', 'Right', 'Bottom'].map((key) => number(entry, key));
      if (![left, top, right, bottom].every((value) => Number.isFinite(value))) {
        return { unknown: 'Mask/CircularGradient' };
      }
      // (Left, Top) and (Right, Bottom) are the ellipse's box corners turned by Angle: half the
      // corner-to-corner vector, in pixels, is the radii turned by the angle (immich-raw's reading).
      const angle = number(entry, 'Angle', 0);
      const turn = (angle * Math.PI) / 180;
      const size = photo ?? { width: 1, height: 1 };
      const halfX = ((right - left) / 2) * size.width;
      const halfY = ((bottom - top) / 2) * size.height;
      const rx = Math.abs(halfX * Math.cos(turn) + halfY * Math.sin(turn)) / size.width;
      const ry = Math.abs(-halfX * Math.sin(turn) + halfY * Math.cos(turn)) / size.height;
      return {
        comp: {
          kind: 'radial',
          c: { x: tidy((left + right) / 2), y: tidy((top + bottom) / 2) },
          rx: tidy(rx),
          ry: tidy(ry),
          angle,
          feather: clamp(number(entry, 'Feather', RADIAL_FEATHER.default), RADIAL_FEATHER.min, RADIAL_FEATHER.max),
        },
        outside: container === 'MaskGroupBasedCorrections' ? false : flagOf(entry, 'Flipped') !== true,
        unsized: photo === null && Math.sin(turn) !== 0,
      };
    }
    case 'Mask/Aggregate': {
      const strokes: Stroke[] = [];
      for (const child of items(entry.Masks)) {
        if (isStruct(child) && flagOf(child, 'MaskActive') !== false && text(child.What) === 'Mask/Paint') {
          strokes.push(...strokesFromPaint(child, isErase(child)));
        }
      }
      return { comp: { kind: 'brush', strokes } };
    }
    case 'Mask/RangeMask': {
      return { range: rangeKind(isStruct(entry.CorrectionRangeMask) ? entry.CorrectionRangeMask : entry) };
    }
    case 'Mask/Image': {
      return { ai: true };
    }
    default: {
      return { unknown: what || 'unknown' };
    }
  }
};

/** Lightroom stores Intersect as a subtracted inverted component; ours has the operation itself. */
const settle = (op: MaskOp, invert: boolean): { op: MaskOp; invert: boolean } => {
  if (invert && op === 'subtract') {
    return { op: 'intersect', invert: false };
  }
  if (invert && op === 'intersect') {
    return { op: 'subtract', invert: false };
  }
  return { op, invert };
};

const localAdjustments = (correction: XmpStruct) => {
  const adj: Record<string, number> = {};
  const unmapped: string[] = [];
  /** Kept in the mask, but the engine does not render them yet. */
  const unrendered: string[] = [];
  const modern = Object.keys(correction).some((field) => field.endsWith('2012'));
  for (const [field, value] of Object.entries(correction)) {
    const row = LOCAL_ROWS[field];
    if (row) {
      const raw = toNumber(text(value));
      if (!Number.isFinite(raw)) {
        continue;
      }
      const [key, factor] = row;
      const range = LOCAL_ADJUSTMENTS[key];
      const scaled = key === 'colourHue' ? ((Math.round(raw) % 360) + 360) % 360 : tidy(raw * factor);
      const limited = clamp(scaled, range.min, range.max);
      if (limited !== range.default) {
        adj[key] = limited;
        if (UNRENDERED_LOCALS.includes(key)) {
          unrendered.push(field);
        }
      }
      continue;
    }
    let moved = false;
    if (LOCAL_CURVES.has(field)) {
      // An untouched curve is the diagonal.
      moved = items(value).some((point) => {
        const [x, y] = (text(point) ?? '')
          .split(/[\s,]+/)
          .filter(Boolean)
          .map(Number);
        return x !== y;
      });
    } else if (field.startsWith('Local') && !(modern && LEGACY_LOCALS.has(field))) {
      if (Array.isArray(value)) {
        moved = value.some((item) => typeof item !== 'string' || item.trim() !== '');
      } else {
        const raw = toNumber(text(value));
        moved = Number.isFinite(raw) && raw !== (LOCAL_NEUTRAL[field] ?? 0);
      }
    }
    if (moved) {
      unmapped.push(field);
    }
  }
  // The colour swatch's hue means nothing without an amount of it.
  if (!adj.colourSat) {
    delete adj.colourHue;
  }
  return { adj, unmapped: unmapped.sort(), unrendered: unrendered.sort() };
};

const convert = (
  correction: XmpStruct,
  container: MaskContainer,
  index: number,
  photo: PhotoSize | null,
): { mask: Mask; flags: ImportFlag[] } => {
  const setting = `${container}[${index}]`;
  const id = `${ID_PREFIX[container]}-${index}`;
  const name = (text(correction.CorrectionName) || `${DEFAULT_NAMES[container]} ${index + 1}`).slice(0, 60);
  const flags: ImportFlag[] = [];
  const comps: MaskComp[] = [];
  const ranges = new Set<RangeKind>();
  const unknown = new Set<string>();
  let ai = false;
  let unsized = false;
  // Process 2012 brush strokes after a shape: added strokes and erasing strokes (which take from
  // the whole mask) go to brush components of their own.
  let paint: { pure: BrushComp | null; add: BrushComp | null; subtract: BrushComp | null } = {
    pure: null,
    add: null,
    subtract: null,
  };
  const nextId = () => `${id}-c${comps.length}`;
  const brush = (op: MaskOp): BrushComp => {
    const comp: BrushComp = { id: nextId(), kind: 'brush', op, invert: false, strokes: [] };
    comps.push(comp);
    return comp;
  };

  for (const entry of items(correction.CorrectionMasks)) {
    if (!isStruct(entry) || flagOf(entry, 'MaskActive') === false) {
      continue;
    }
    const what = text(entry.What) ?? '';
    if (what === 'Mask/Paint') {
      const erase = isErase(entry);
      const strokes = strokesFromPaint(entry, erase);
      if (strokes.length === 0) {
        continue;
      }
      if (paint.pure || comps.length === 0) {
        // Strokes on their own: one brush, erasing strokes in order.
        paint.pure ??= brush('add');
        paint.pure.strokes.push(...strokes);
      } else {
        const key = erase ? 'subtract' : 'add';
        paint[key] ??= brush(key);
        paint[key].strokes.push(...strokes.map((stroke) => ({ ...stroke, erase: false })));
      }
      continue;
    }
    paint = { pure: null, add: null, subtract: null };
    const blend = number(entry, 'MaskBlendMode', 0);
    const op: MaskOp =
      blend === 2 ? 'intersect' : blend === 1 || number(entry, 'MaskValue', 1) <= 0 ? 'subtract' : 'add';
    const shape = shapeOf(entry, what, container, photo);
    if ('ai' in shape) {
      ai = true;
    } else if ('range' in shape) {
      if (shape.range) {
        ranges.add(shape.range);
      }
    } else if ('unknown' in shape) {
      unknown.add(shape.unknown);
    } else if (shape.comp.kind !== 'brush' || (shape.comp as BrushComp).strokes.length > 0) {
      const settled = settle(op, (flagOf(entry, 'MaskInverted') === true) !== (shape.outside ?? false));
      // Subtracting or intersecting before anything was added selects nothing.
      if (comps.length > 0 || settled.op === 'add') {
        comps.push({ ...shape.comp, id: nextId(), ...settled } as MaskComp);
        unsized ||= shape.unsized ?? false;
      }
    }
  }

  // Before Lightroom 11 a range mask refined the whole correction.
  if (isStruct(correction.CorrectionRangeMask)) {
    const kind = rangeKind(correction.CorrectionRangeMask);
    if (kind) {
      ranges.add(kind);
    }
  }

  for (const range of ranges) {
    flags.push({
      setting: `${setting}.range.${range}`,
      kind: 'dropped',
      reason: { code: 'mask-range', mask: name, range },
    });
  }
  if (ai) {
    flags.push({ setting: `${setting}.ai`, kind: 'dropped', reason: { code: 'mask-ai', mask: name } });
  }
  for (const shape of unknown) {
    flags.push({
      setting: `${setting}.shape.${shape}`,
      kind: 'dropped',
      reason: { code: 'mask-shape', mask: name, shape },
    });
  }
  if (unsized && !ai) {
    flags.push({ setting: `${setting}.photo`, kind: 'approximated', reason: { code: 'mask-photo-size', mask: name } });
  }

  const { adj, unmapped, unrendered } = localAdjustments(correction);
  if (unmapped.length > 0) {
    flags.push({
      setting: `${setting}.settings`,
      kind: 'dropped',
      reason: { code: 'mask-settings', mask: name, settings: unmapped },
    });
  }
  if (unrendered.length > 0) {
    flags.push({
      setting: `${setting}.unrendered`,
      kind: 'dropped',
      reason: { code: 'mask-unrendered', mask: name, settings: unrendered },
    });
  }
  const amount = number(correction, 'CorrectionAmount', 1) * 100;
  const limited = clamp(tidy(amount), MASK_AMOUNT.min, MASK_AMOUNT.max);
  if (limited !== tidy(amount)) {
    flags.push({
      setting: `${setting}.amount`,
      kind: 'approximated',
      reason: { code: 'mask-amount', mask: name, amount: tidy(amount), limitedTo: limited },
    });
  }

  return {
    mask: {
      id,
      name,
      visible: flagOf(correction, 'CorrectionActive') !== false,
      amount: limited,
      // An AI selection cannot be found again here, so nothing of the mask's shape is kept: what is
      // left of it would select something else.
      comps: ai ? [] : comps,
      adj,
    },
    flags,
  };
};

/**
 * Lightroom's local corrections as masks, in Lightroom's order, with a flag for each container
 * (its masks' local adjustments are approximations of Lightroom's) and one for everything lost.
 * Pure and deterministic: a mask's id comes from where it sits in the sidecar.
 */
export const importMasks = (settings: Pick<CrsSettings, 'structs'>, context: MasksImportContext = {}): MasksImport => {
  const { turns, mirror } = ORIENTATION_TURNS[context.orientation ?? 1] ?? ORIENTATION_TURNS[1];
  // Lightroom's numbers are the sensor's: a turned radial needs the sensor image's shape.
  const turned = context.photo ?? null;
  const sensor = turned && turns % 2 === 1 ? { width: turned.height, height: turned.width } : turned;
  const masks: Mask[] = [];
  const flags: ImportFlag[] = [];
  for (const container of MASK_CONTAINERS) {
    const corrections = settings.structs[container];
    if (corrections === undefined) {
      continue;
    }
    const detail: ImportFlag[] = [];
    let count = 0;
    for (const [index, correction] of corrections.entries()) {
      if (!isStruct(correction)) {
        continue;
      }
      const converted = convert(correction, container, index, sensor);
      masks.push(converted.mask);
      detail.push(...converted.flags);
      count++;
    }
    flags.push(
      count === 0
        ? { setting: container, kind: 'exact', reason: { code: 'default' } }
        : { setting: container, kind: 'approximated', reason: { code: 'masks', count } },
      ...detail,
    );
  }
  // More than the engine takes is kept as Lightroom had it and rendered thinned (masks-request.ts).
  const limit = limitPassed(masks);
  const last = MASK_CONTAINERS.filter((container) => settings.structs[container] !== undefined).at(-1);
  if (limit && last) {
    flags.push({ setting: `${last}[limits]`, kind: 'approximated', reason: { code: 'mask-limits', limit } });
  }
  const upright = turnMasks(masks, turns);
  return { masks: mirror ? mirrorMasks(upright) : upright, flags };
};
