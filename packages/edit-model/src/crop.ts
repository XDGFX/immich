// Crop mode's geometry, pure. Everything is in the turned photograph (after the quarter turns and the
// mirror), whose aspect is its pixel width ÷ height; turning is done in pixel space through it.
import { PART_SCHEMAS, type CropPart } from './edit.js';

/**
 * A crop frame on the turned photograph: its centre (`cx`, `cy`) and size (`w`, `h`) as fractions of
 * the photograph's width and height, measured before `angle` turns it clockwise about its centre.
 */
export type Frame = { cx: number; cy: number; w: number; h: number; angle: number };

/** A point as fractions of the turned photograph's width and height. */
export type Point = { x: number; y: number };

/** The smallest frame side, as a fraction of the photograph's shorter side. */
export const MIN_SIDE = 0.02;

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Turns a vector clockwise on screen (y down) by `degrees`. */
const turn = ({ x, y }: Point, degrees: number): Point => {
  const c = Math.cos(radians(degrees));
  const s = Math.sin(radians(degrees));
  return { x: x * c - y * s, y: x * s + y * c };
};

const round = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * The frame a crop part states on a turned photograph of `aspect`. Lightroom's four numbers are two
 * opposite corners of the turned frame, (left, top) and (right, bottom), not its edges: the engine's
 * `cropFrame` (engine/request/geometry.mjs) reads them so, and this must agree with it.
 */
export const frameOf = ({ left, top, right, bottom, angle }: CropPart, aspect: number): Frame => {
  const c = Math.cos(radians(angle));
  const s = Math.sin(radians(angle));
  const dx = (right - left) * aspect;
  const dy = bottom - top;
  return {
    cx: (left + right) / 2,
    cy: (top + bottom) / 2,
    w: Math.abs(dx * c + dy * s) / aspect,
    h: Math.abs(-dx * s + dy * c),
    angle,
  };
};

/** The crop part's numbers for a frame: its top-left and bottom-right corners, and its angle. */
export const edgesOf = (
  frame: Frame,
  aspect: number,
): Pick<CropPart, 'top' | 'left' | 'bottom' | 'right' | 'angle'> => {
  const [topLeft, , bottomRight] = corners(frame, aspect);
  return {
    left: round(topLeft.x),
    top: round(topLeft.y),
    right: round(bottomRight.x),
    bottom: round(bottomRight.y),
    angle: round(frame.angle) || 0,
  };
};

/** The turned frame's corners as fractions of the photograph, clockwise from its top left. */
export const corners = (frame: Frame, aspect: number): Point[] =>
  [
    { x: -1, y: -1 },
    { x: 1, y: -1 },
    { x: 1, y: 1 },
    { x: -1, y: 1 },
  ].map((sign) => {
    const offset = turn({ x: (sign.x * frame.w * aspect) / 2, y: (sign.y * frame.h) / 2 }, frame.angle);
    return { x: frame.cx + offset.x / aspect, y: frame.cy + offset.y };
  });

/** The frame's pixel ratio, width ÷ height. */
export const ratioOf = (frame: Frame, aspect: number) => (frame.w * aspect) / frame.h;

/**
 * Corners that enclose nothing: they meet, or with no straighten they share a side. Nothing can
 * render such a crop, and the engine refuses it.
 */
export const isEmptyCrop = ({
  left,
  top,
  right,
  bottom,
  angle,
}: Pick<CropPart, 'left' | 'top' | 'right' | 'bottom' | 'angle'>) =>
  (left === right && top === bottom) || (angle === 0 && (left === right || top === bottom));

/** The rendered frame's size in pixels on a turned photograph of `width` × `height`, as the engine makes it. */
export const croppedSize = (crop: CropPart, width: number, height: number) => {
  const frame = frameOf(crop, width / height);
  return { width: Math.round(frame.w * width), height: Math.round(frame.h * height) };
};

const EPSILON = 1e-9;

/** The turned photograph without lens correction: all of [0, 1] × [0, 1] has pixels. */
export const wholePhoto = ({ x, y }: Point) => x >= -EPSILON && x <= 1 + EPSILON && y >= -EPSILON && y <= 1 + EPSILON;

/**
 * Where a polygon of the turned photograph's fractions has pixels (the bundle's `validRegion`): a
 * point inside it or on its edge.
 */
export const withinPolygon =
  (polygon: readonly (readonly [number, number])[]) =>
  ({ x, y }: Point) => {
    let inside = false;
    for (let index = 0; index < polygon.length; index++) {
      const [ax, ay] = polygon[index];
      const [bx, by] = polygon[(index + 1) % polygon.length];
      const onLine = Math.abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) <= EPSILON;
      const between =
        x >= Math.min(ax, bx) - EPSILON &&
        x <= Math.max(ax, bx) + EPSILON &&
        y >= Math.min(ay, by) - EPSILON &&
        y <= Math.max(ay, by) + EPSILON;
      if (onLine && between) {
        return true;
      }
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) {
        inside = !inside;
      }
    }
    return inside;
  };

/** Whether the turned frame lies on the photograph: no empty corner shows. */
export const fitsInRotated = (frame: Frame, aspect: number, hasPixels: (point: Point) => boolean = wholePhoto) =>
  corners(frame, aspect).every((point) => hasPixels(point));

/** Whether the corners the crop part holds are fractions of the photograph (0–1), all it can hold. */
export const edgesInRange = (frame: Frame, aspect: number) => {
  const [topLeft, , bottomRight] = corners(frame, aspect);
  return wholePhoto(topLeft) && wholePhoto(bottomRight);
};

/** What crop mode keeps a frame to. */
export type FrameRule = (frame: Frame) => boolean;

/**
 * The rule for a turned photograph of `aspect`: with "Keep photo in frame" no empty corner may show;
 * without it the edges only stay within the photograph. `hasPixels` is the seam for the area a lens
 * correction leaves (the bundle's `validRegion`); without it the whole photograph has pixels.
 */
export const frameRule =
  ({
    keepInFrame,
    aspect,
    hasPixels = wholePhoto,
  }: {
    keepInFrame: boolean;
    aspect: number;
    hasPixels?: (point: Point) => boolean;
  }): FrameRule =>
  (frame) => {
    if (
      Math.min(frame.w * aspect, frame.h) < MIN_SIDE * Math.min(aspect, 1) - EPSILON ||
      !edgesInRange(frame, aspect)
    ) {
      return false;
    }
    return !keepInFrame || fitsInRotated(frame, aspect, hasPixels);
  };

/**
 * The largest frame of pixel ratio `ratio` (width ÷ height), centred and turned by `angle`, that
 * keeps the whole photograph in frame.
 */
export const largestFrame = (ratio: number, angle: number, aspect: number): Frame => {
  const c = Math.abs(Math.cos(radians(angle)));
  const s = Math.abs(Math.sin(radians(angle)));
  // Height in photograph heights, limited by the photograph's width and by its height.
  const height = Math.min(aspect / (ratio * c + s), 1 / (ratio * s + c));
  return { cx: 0.5, cy: 0.5, w: (ratio * height) / aspect, h: height, angle };
};

/**
 * The frame furthest along a change that keeps the rule, found by halving: `at(t)` is the frame at
 * that fraction of the change, and `at(0)` keeps it.
 */
export const limit = (at: (t: number) => Frame, rule: FrameRule): Frame => {
  if (rule(at(1))) {
    return at(1);
  }
  let low = 0;
  let high = 1;
  for (let index = 0; index < 40; index++) {
    const middle = (low + high) / 2;
    if (rule(at(middle))) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return at(low);
};

/**
 * Keeps a frame to the rule by shrinking it about its centre (moved onto the photograph first if it
 * is off it): the largest that keeps the rule, never larger than `frame`.
 */
export const constrain = (frame: Frame, rule: FrameRule): Frame => {
  if (rule(frame)) {
    return frame;
  }
  const cx = Math.min(1, Math.max(0, frame.cx));
  const cy = Math.min(1, Math.max(0, frame.cy));
  return limit((t) => {
    const scale = MIN_SIDE + (1 - MIN_SIDE) * t;
    return { ...frame, cx, cy, w: frame.w * scale, h: frame.h * scale };
  }, rule);
};

/**
 * Straightens `base` (the frame as the straighten began) to `angle` about its centre. With "Keep
 * photo in frame" it shrinks until no empty corner shows, and grows back as the angle returns.
 */
export const straighten = (base: Frame, angle: number, rule: FrameRule): Frame => {
  const { min, max } = PART_SCHEMAS.crop.angle;
  return constrain({ ...base, angle: Math.min(max, Math.max(min, angle)) }, rule);
};

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** A frame whose centre is offset (`ox`, `oy`) photograph heights along `frame`'s own axes, with a new pixel size. */
const place = (frame: Frame, aspect: number, ox: number, oy: number, width: number, height: number): Frame => {
  const offset = turn({ x: ox, y: oy }, frame.angle);
  return {
    cx: frame.cx + offset.x / aspect,
    cy: frame.cy + offset.y,
    w: width / aspect,
    h: height,
    angle: frame.angle,
  };
};

/**
 * The frame with an edge or corner dragged by (`dx`, `dy`) photograph heights along the frame's own
 * axes; the opposite edge or corner stays put. With a `ratio` the frame keeps it: an edge drag
 * resizes the other side about its middle, a corner drag follows the larger change.
 */
export const resize = (frame: Frame, aspect: number, handle: Handle, dx: number, dy: number, ratio: number | null) => {
  const min = MIN_SIDE * Math.min(aspect, 1);
  let left = (-frame.w * aspect) / 2;
  let right = (frame.w * aspect) / 2;
  let top = -frame.h / 2;
  let bottom = frame.h / 2;
  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');
  if (west) {
    left = Math.min(left + dx, right - min);
  }
  if (east) {
    right = Math.max(right + dx, left + min);
  }
  if (north) {
    top = Math.min(top + dy, bottom - min);
  }
  if (south) {
    bottom = Math.max(bottom + dy, top + min);
  }
  if (ratio !== null) {
    let width = right - left;
    let height = bottom - top;
    if ((west || east) && (north || south)) {
      height = Math.max(height, width / ratio);
      width = height * ratio;
    } else if (west || east) {
      height = width / ratio;
    } else {
      width = height * ratio;
    }
    // The dragged side moves; the opposite side stays; a side neither dragged nor opposite is centred.
    if (west) {
      left = right - width;
    } else if (!east) {
      left = (left + right) / 2 - width / 2;
    }
    right = left + width;
    if (north) {
      top = bottom - height;
    } else if (!south) {
      top = (top + bottom) / 2 - height / 2;
    }
    bottom = top + height;
  }
  return place(frame, aspect, (left + right) / 2, (top + bottom) / 2, right - left, bottom - top);
};

/** The frame moved by (`dx`, `dy`) photograph heights along its own axes. */
export const move = (frame: Frame, aspect: number, dx: number, dy: number) =>
  place(frame, aspect, dx, dy, frame.w * aspect, frame.h);

/**
 * The same frame once the photograph is turned a quarter clockwise: the frame turns with it and keeps
 * its tilt against the photograph's sides.
 */
export const turnFrame = ({ cx, cy, w, h, angle }: Frame): Frame => ({ cx: 1 - cy, cy: cx, w: h, h: w, angle });

/** The same frame once the photograph is mirrored left to right: its tilt reverses. */
export const mirrorFrame = (frame: Frame): Frame => ({ ...frame, cx: 1 - frame.cx, angle: -frame.angle || 0 });

/**
 * The crop part's turns and mirror after one more quarter turn as the photograph is shown (clockwise
 * or not). Turns come before the mirror, so a mirrored photograph turns the other way.
 */
export const turned = (
  { quarterTurns, mirror }: Pick<CropPart, 'quarterTurns' | 'mirror'>,
  clockwise: boolean,
): Pick<CropPart, 'quarterTurns' | 'mirror'> => ({
  quarterTurns: (quarterTurns + (clockwise === mirror ? 3 : 1)) % 4,
  mirror,
});

/** Whether a crop part is at its defaults: nothing cropped, straightened, turned or mirrored. */
export const isUncropped = (crop: CropPart) =>
  (Object.keys(PART_SCHEMAS.crop) as (keyof CropPart)[]).every((key) => crop[key] === PART_SCHEMAS.crop[key].default);
