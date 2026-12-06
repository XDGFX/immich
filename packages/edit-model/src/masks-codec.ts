// The masks part in a sidecar: `ff:Masks`, a list of masks inside an `ff:Edits` entry. An edit with
// no mask writes no `ff:Masks`. Points are written as `x,y`, and a stroke's points as one text of
// them, so a long stroke stays one value whatever layout Lightroom rewrites the sidecar into.

import {
  LOCAL_ADJUSTMENTS,
  MASK_AMOUNT,
  MASK_KINDS,
  MASK_OPS,
  type Mask,
  type MaskComp,
  type MaskKind,
  type MaskOp,
  type Pt,
  type Stroke,
} from './masks.js';
import type { RdfStruct, RdfValue } from './rdf.js';

/** Thrown on an `ff:Masks` that is not one: the sidecar reads as unreadable, with this message. */
export class MasksUnreadable extends Error {}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const pascal = (key: string) => key[0].toUpperCase() + key.slice(1);
const boolean = (value: boolean) => (value ? 'True' : 'False');
const point = ({ x, y }: Pt) => `${x},${y}`;

const encodeStroke = (stroke: Stroke): RdfStruct => ({
  size: String(stroke.size),
  feather: String(stroke.feather),
  flow: String(stroke.flow),
  density: String(stroke.density),
  erase: boolean(stroke.erase),
  pts: stroke.pts.map((pt) => point(pt)).join(' '),
});

const encodeComp = (comp: MaskComp): RdfStruct => {
  const base: RdfStruct = { id: comp.id, kind: comp.kind, op: comp.op, invert: boolean(comp.invert) };
  switch (comp.kind) {
    case 'brush': {
      return { ...base, strokes: comp.strokes.map((stroke) => encodeStroke(stroke)) };
    }
    case 'linear': {
      return { ...base, a: point(comp.a), b: point(comp.b) };
    }
    case 'radial': {
      return {
        ...base,
        c: point(comp.c),
        rx: String(comp.rx),
        ry: String(comp.ry),
        angle: String(comp.angle),
        feather: String(comp.feather),
      };
    }
  }
};

/** The masks as an `ff:Masks` value. Only the local adjustments that have moved are written. */
export const encodeMasks = (masks: readonly Mask[]): RdfValue =>
  masks.map((mask) => ({
    id: mask.id,
    name: mask.name,
    visible: boolean(mask.visible),
    amount: String(mask.amount),
    adj: Object.fromEntries(
      Object.entries(mask.adj)
        .filter(([key, value]) => key in LOCAL_ADJUSTMENTS && value !== LOCAL_ADJUSTMENTS[key].default)
        .map(([key, value]) => [key, String(value)]),
    ),
    comps: mask.comps.map((comp) => encodeComp(comp)),
  }));

const fail = (message: string): never => {
  throw new MasksUnreadable(message);
};

/** An empty list or struct may come back as empty text once another program has rewritten it. */
const list = (value: RdfValue | undefined, what: string): RdfValue[] => {
  if (value === undefined || value === '') {
    return [];
  }
  return Array.isArray(value) ? value : fail(`${what} is not a list`);
};

const struct = (value: RdfValue | undefined, what: string): RdfStruct => {
  if (value === undefined || value === '') {
    return {};
  }
  return typeof value === 'string' || Array.isArray(value) ? fail(`${what} is not a struct`) : value;
};

const text = (value: RdfValue | undefined, what: string): string =>
  typeof value === 'string' ? value : fail(`${what} is ${value === undefined ? 'missing' : 'not a single value'}`);

const number = (value: RdfValue | undefined, what: string) => {
  const raw = text(value, what);
  return NUMBER.test(raw) ? Number(raw) : fail(`${what} is not a number: ${JSON.stringify(raw)}`);
};

const flag = (value: RdfValue | undefined, what: string, fallback?: boolean) => {
  if (value === undefined && fallback !== undefined) {
    return fallback;
  }
  const raw = text(value, what);
  if (/^true$/i.test(raw)) {
    return true;
  }
  return /^false$/i.test(raw) ? false : fail(`${what} is not True or False: ${JSON.stringify(raw)}`);
};

const oneOf = <T extends string>(options: readonly T[], value: RdfValue | undefined, what: string): T => {
  const raw = text(value, what);
  return (options as readonly string[]).includes(raw)
    ? (raw as T)
    : fail(`${what} is not one of ${options.join(', ')}: ${JSON.stringify(raw)}`);
};

const decodePoint = (raw: string, what: string): Pt => {
  const parts = raw.split(',');
  if (parts.length !== 2 || !parts.every((part) => NUMBER.test(part))) {
    fail(`${what} has a point that is not "x,y": ${JSON.stringify(raw)}`);
  }
  return { x: Number(parts[0]), y: Number(parts[1]) };
};

const decodeStroke = (value: RdfValue, what: string): Stroke => {
  const fields = struct(value, what);
  return {
    size: number(fields.Size, `${what}/ff:Size`),
    feather: number(fields.Feather, `${what}/ff:Feather`),
    flow: number(fields.Flow, `${what}/ff:Flow`),
    density: number(fields.Density, `${what}/ff:Density`),
    erase: flag(fields.Erase, `${what}/ff:Erase`, false),
    pts: text(fields.Pts ?? '', `${what}/ff:Pts`)
      .split(/\s+/)
      .filter((item) => item !== '')
      .map((item) => decodePoint(item, `${what}/ff:Pts`)),
  };
};

const decodeComp = (value: RdfValue, what: string): MaskComp => {
  const fields = struct(value, what);
  const base = {
    id: text(fields.Id, `${what}/ff:Id`),
    op: oneOf<MaskOp>(MASK_OPS, fields.Op, `${what}/ff:Op`),
    invert: flag(fields.Invert, `${what}/ff:Invert`, false),
  };
  const kind = oneOf<MaskKind>(MASK_KINDS, fields.Kind, `${what}/ff:Kind`);
  switch (kind) {
    case 'brush': {
      return {
        ...base,
        kind,
        strokes: list(fields.Strokes, `${what}/ff:Strokes`).map((stroke) => decodeStroke(stroke, `${what}/ff:Strokes`)),
      };
    }
    case 'linear': {
      return {
        ...base,
        kind,
        a: decodePoint(text(fields.A, `${what}/ff:A`), `${what}/ff:A`),
        b: decodePoint(text(fields.B, `${what}/ff:B`), `${what}/ff:B`),
      };
    }
    case 'radial': {
      return {
        ...base,
        kind,
        c: decodePoint(text(fields.C, `${what}/ff:C`), `${what}/ff:C`),
        rx: number(fields.Rx, `${what}/ff:Rx`),
        ry: number(fields.Ry, `${what}/ff:Ry`),
        angle: number(fields.Angle, `${what}/ff:Angle`),
        feather: number(fields.Feather, `${what}/ff:Feather`),
      };
    }
  }
};

const decodeMask = (value: RdfValue): Mask => {
  const fields = struct(value, 'An ff:Masks entry');
  const id = text(fields.Id, 'ff:Masks/ff:Id');
  const what = `Mask ${id}`;
  const adjustments = struct(fields.Adj, `${what}/ff:Adj`);
  const adj: Record<string, number> = {};
  // A local adjustment this build does not know is left out, as an unknown part's field is.
  for (const key of Object.keys(LOCAL_ADJUSTMENTS)) {
    const written = adjustments[pascal(key)];
    if (written !== undefined) {
      adj[key] = number(written, `${what}/ff:Adj/ff:${pascal(key)}`);
    }
  }
  const comps = list(fields.Comps, `${what}/ff:Comps`).map((comp) => decodeComp(comp, `${what}/ff:Comps`));
  if (new Set(comps.map((comp) => comp.id)).size !== comps.length) {
    fail(`${what} has two components with one ff:Id`);
  }
  return {
    id,
    name: fields.Name === undefined ? '' : text(fields.Name, `${what}/ff:Name`),
    visible: flag(fields.Visible, `${what}/ff:Visible`, true),
    amount: fields.Amount === undefined ? MASK_AMOUNT.default : number(fields.Amount, `${what}/ff:Amount`),
    comps,
    adj,
  };
};

/** Reads an `ff:Masks` value; a missing one is no masks. Throws MasksUnreadable on anything else. */
export const decodeMasks = (value: RdfValue | undefined): Mask[] => {
  const masks = list(value, 'ff:Masks').map((mask) => decodeMask(mask));
  if (new Set(masks.map((mask) => mask.id)).size !== masks.length) {
    fail('Two ff:Masks entries share an ff:Id');
  }
  return masks;
};
