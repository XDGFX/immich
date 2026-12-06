// Masks between the turned photograph, where they are stored, and the frame, the cropped output
// that the screen shows and sync is relative to (engine/request/README.md, "Version 4: geometry").
// The crop is taken as the contract's eight numbers, whatever part of the edit holds them.

import type { Mask, MaskComp, PhotoSize, Pt } from './masks.js';

export type CropGeometry = {
  enabled: boolean;
  /** Clockwise quarter turns, 0–3. */
  quarterTurns: number;
  mirror: boolean;
  /** Straighten, degrees: positive turns the crop rectangle clockwise about its centre. */
  angle: number;
  /** (left, top) and (right, bottom): two opposite corners of the crop rectangle, not its edges. */
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export const WHOLE_PHOTO: CropGeometry = {
  enabled: true,
  quarterTurns: 0,
  mirror: false,
  angle: 0,
  left: 0,
  top: 0,
  right: 1,
  bottom: 1,
};

/** A photo's geometry: its crop, and its turned photograph's size in pixels (only the shape matters). */
export type PhotoFrame = { crop: CropGeometry; photo: PhotoSize };

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const turns = (crop: CropGeometry) => ((Math.round(crop.quarterTurns) % 4) + 4) % 4;

/**
 * The frame a crop cuts, as engine/request/geometry.mjs `cropFrame` has it: (left, top) and
 * (right, bottom) are two opposite corners of the rectangle, as points of the turned photograph, and
 * its sides run along the photograph's axes turned by `angle`. Its centre and size are in
 * turned-photograph pixels. mask-frame.spec.ts holds that file's reference numbers.
 */
const cropFrame = ({ crop, photo }: PhotoFrame) => {
  const angle = radians(crop.angle);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = (crop.right - crop.left) * photo.width;
  const dy = (crop.bottom - crop.top) * photo.height;
  return {
    cx: ((crop.left + crop.right) / 2) * photo.width,
    cy: ((crop.top + crop.bottom) / 2) * photo.height,
    width: Math.abs(dx * cos + dy * sin),
    height: Math.abs(-dx * sin + dy * cos),
    cos,
    sin,
  };
};

/**
 * The frame's size in pixels at the turned photograph's scale, unrounded. With the crop off the frame
 * is the whole photograph, unturned.
 */
export const frameSize = (frame: PhotoFrame): PhotoSize => {
  const { crop, photo } = frame;
  if (!crop.enabled) {
    return turns(crop) % 2 === 1 ? { width: photo.height, height: photo.width } : { ...photo };
  }
  const { width, height } = cropFrame(frame);
  return { width, height };
};

/** A point of the frame, in fractions of it, as fractions of the turned photograph. */
export const frameToPhoto = (frame: PhotoFrame, { x: s, y: t }: Pt): Pt => {
  const { crop, photo } = frame;
  if (!crop.enabled) {
    // The unturned photograph, turned clockwise and then mirrored.
    let x = s;
    let y = t;
    for (let turn = 0; turn < turns(crop); turn++) {
      [x, y] = [1 - y, x];
    }
    return { x: crop.mirror ? 1 - x : x, y };
  }
  const { cx, cy, width, height, cos, sin } = cropFrame(frame);
  const dx = (s - 0.5) * width;
  const dy = (t - 0.5) * height;
  return { x: (cx + dx * cos - dy * sin) / photo.width, y: (cy + dx * sin + dy * cos) / photo.height };
};

/** A point of the turned photograph, in fractions of it, as fractions of the frame. */
export const photoToFrame = (frame: PhotoFrame, { x: u, y: v }: Pt): Pt => {
  const { crop, photo } = frame;
  if (!crop.enabled) {
    let x = crop.mirror ? 1 - u : u;
    let y = v;
    for (let turn = 0; turn < turns(crop); turn++) {
      [x, y] = [y, 1 - x];
    }
    return { x, y };
  }
  const { cx, cy, width, height, cos, sin } = cropFrame(frame);
  const px = u * photo.width - cx;
  const py = v * photo.height - cy;
  return { x: 0.5 + (px * cos + py * sin) / width, y: 0.5 + (-px * sin + py * cos) / height };
};

/**
 * The turned photograph's size at the scale at which its frame is `frame` pixels: what a screen
 * showing the frame knows. With the crop off and an odd number of turns it is the frame's, swapped.
 */
export const photoSizeFor = (crop: CropGeometry, frame: PhotoSize): PhotoSize => {
  if (!crop.enabled) {
    return turns(crop) % 2 === 1 ? { width: frame.height, height: frame.width } : { ...frame };
  }
  const angle = radians(crop.angle);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // The corner-to-corner vector is the frame's diagonal turned by the angle; which diagonal depends
  // on which corners the crop names, so take the one that gives a photograph of positive size.
  for (const [alongX, alongY] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ]) {
    const dx = alongX * frame.width * cos - alongY * frame.height * sin;
    const dy = alongX * frame.width * sin + alongY * frame.height * cos;
    const width = dx / (crop.right - crop.left);
    const height = dy / (crop.bottom - crop.top);
    if (width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height)) {
      return { width, height };
    }
  }
  return { ...frame };
};

const longer = ({ width, height }: PhotoSize) => Math.max(width, height);
const tidy = (value: number) => Number(value.toPrecision(12));
const tidyPt = ({ x, y }: Pt): Pt => ({ x: tidy(x), y: tidy(y) });

/** The angle, in degrees, nearest `near` among those naming the same axis (an axis has no direction). */
const axisNear = (degrees: number, near: number) => {
  const turned = degrees + 180 * Math.round((near - degrees) / 180);
  return ((((turned + 180) % 360) + 360) % 360) - 180;
};

/**
 * An ellipse through a map of the plane that keeps straight lines straight: still an ellipse. Its
 * axes come from the map of its two radii; `rx` stays the axis nearest where the old one landed.
 */
const mapEllipse = (
  comp: Extract<MaskComp, { kind: 'radial' }>,
  from: PhotoSize,
  to: PhotoSize,
  mapPx: (point: Pt) => Pt,
): Pick<Extract<MaskComp, { kind: 'radial' }>, 'rx' | 'ry' | 'angle'> => {
  const angle = radians(comp.angle);
  const centre = { x: comp.c.x * from.width, y: comp.c.y * from.height };
  const origin = mapPx(centre);
  const arm = (dx: number, dy: number) => {
    const end = mapPx({ x: centre.x + dx, y: centre.y + dy });
    return { x: end.x - origin.x, y: end.y - origin.y };
  };
  const rx = comp.rx * from.width;
  const ry = comp.ry * from.height;
  const p = arm(rx * Math.cos(angle), rx * Math.sin(angle));
  const q = arm(-ry * Math.sin(angle), ry * Math.cos(angle));
  // The ellipse is every p·cos(t) + q·sin(t): the eigenvectors of [p q][p q]ᵀ are its axes.
  const a = p.x * p.x + q.x * q.x;
  const b = p.x * p.y + q.x * q.y;
  const d = p.y * p.y + q.y * q.y;
  const mean = (a + d) / 2;
  const spread = Math.hypot((a - d) / 2, b);
  const major = Math.sqrt(mean + spread);
  const minor = Math.sqrt(Math.max(0, mean - spread));
  const landed = (Math.atan2(p.y, p.x) * 180) / Math.PI;
  // A circle has no axes of its own: it keeps the direction its first radius landed on.
  if (spread <= mean * 1e-9) {
    return { rx: tidy(major / to.width), ry: tidy(minor / to.height), angle: tidy(landed) };
  }
  const majorAngle = (Math.atan2(2 * b, a - d) * 90) / Math.PI;
  const offset = Math.abs(Math.cos(radians(landed - majorAngle)));
  const [alongX, alongY, axis] = offset >= Math.SQRT1_2 ? [major, minor, majorAngle] : [minor, major, majorAngle + 90];
  return {
    rx: tidy(alongX / to.width),
    ry: tidy(alongY / to.height),
    angle: tidy(axisNear(axis, landed)),
  };
};

const mapComp = (
  comp: MaskComp,
  from: PhotoSize,
  to: PhotoSize,
  map: (point: Pt) => Pt,
  /** How a round length (a brush's radius), as a fraction of the longer edge, changes. */
  scale: number,
): MaskComp => {
  switch (comp.kind) {
    case 'brush': {
      return {
        ...comp,
        strokes: comp.strokes.map((stroke) => ({
          ...stroke,
          size: tidy(stroke.size * scale),
          pts: stroke.pts.map((point) => tidyPt(map(point))),
        })),
      };
    }
    case 'linear': {
      return { ...comp, a: tidyPt(map(comp.a)), b: tidyPt(map(comp.b)) };
    }
    case 'radial': {
      const mapPx = (point: Pt) => {
        const mapped = map({ x: point.x / from.width, y: point.y / from.height });
        return { x: mapped.x * to.width, y: mapped.y * to.height };
      };
      return { ...comp, c: tidyPt(map(comp.c)), ...mapEllipse(comp, from, to, mapPx) };
    }
  }
};

/**
 * The masks sync copies from one photo onto another: whole, sharing nothing with the source, each
 * component at the same place relative to the frame. Every point goes from the source's turned
 * photograph into its frame and from the target's frame into its turned photograph; a brush keeps
 * its size against the frame's longer edge, and a radial gradient its shape against the frame.
 * Two photos with the same crop and shape get the same numbers.
 */
export const syncMasks = (masks: readonly Mask[], source: PhotoFrame, target: PhotoFrame): Mask[] => {
  const map = (point: Pt) => frameToPhoto(target, photoToFrame(source, point));
  const scale = ((longer(source.photo) / longer(frameSize(source))) * longer(frameSize(target))) / longer(target.photo);
  return masks.map((mask) => ({
    ...mask,
    adj: { ...mask.adj },
    comps: mask.comps.map((comp) => mapComp(comp, source.photo, target.photo, map, scale)),
  }));
};

/**
 * The masks after the photograph is turned a quarter turn clockwise `quarterTurns` times, so each
 * stays on its content: the crop tool calls this when it changes the crop's quarter turns.
 */
export const turnMasks = (masks: readonly Mask[], quarterTurns: number): Mask[] => {
  const count = ((Math.round(quarterTurns) % 4) + 4) % 4;
  const map = (point: Pt) => {
    let { x, y } = point;
    for (let turn = 0; turn < count; turn++) {
      [x, y] = [1 - y, x];
    }
    return { x: tidy(x), y: tidy(y) };
  };
  return masks.map((mask) => ({
    ...mask,
    adj: { ...mask.adj },
    comps: mask.comps.map((comp): MaskComp => {
      switch (comp.kind) {
        case 'brush': {
          return { ...comp, strokes: comp.strokes.map((stroke) => ({ ...stroke, pts: stroke.pts.map(map) })) };
        }
        case 'linear': {
          return { ...comp, a: map(comp.a), b: map(comp.b) };
        }
        case 'radial': {
          // An odd turn swaps which edge each radius is a fraction of; the ellipse's angle is kept.
          const [rx, ry] = count % 2 === 1 ? [comp.ry, comp.rx] : [comp.rx, comp.ry];
          return { ...comp, c: map(comp.c), rx, ry };
        }
      }
    }),
  }));
};

/** The masks after the photograph is mirrored left to right: the crop tool calls this with its mirror. */
export const mirrorMasks = (masks: readonly Mask[]): Mask[] => {
  const map = ({ x, y }: Pt) => ({ x: tidy(1 - x), y });
  return masks.map((mask) => ({
    ...mask,
    adj: { ...mask.adj },
    comps: mask.comps.map((comp): MaskComp => {
      switch (comp.kind) {
        case 'brush': {
          return { ...comp, strokes: comp.strokes.map((stroke) => ({ ...stroke, pts: stroke.pts.map(map) })) };
        }
        case 'linear': {
          return { ...comp, a: map(comp.a), b: map(comp.b) };
        }
        case 'radial': {
          return { ...comp, c: map(comp.c), angle: comp.angle === 0 ? 0 : -comp.angle };
        }
      }
    }),
  }));
};
