// Immich fork: the darkroom's zoomed view, as Fotufilm's own viewer has it (flutter/lib/model/view.dart):
// fit, or a zoom in device pixels per pixel of the full-size frame (1 is 100%), about a centre in
// frame fractions. Zooming keeps the point under the pointer still; panning stops the frame's edges at
// the view's; a zoomed view develops only what it shows, at its scale, with an apron for small pans.
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
/** `zoom` null is fit. */
export type View = { zoom: number | null; centre: Point };
export type Region = { x: number; y: number; width: number; height: number };

/** Fotufilm's zoom steps, 6.25% to 800%. */
export const ZOOM_STEPS = [0.0625, 0.125, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 8];
export const MAX_ZOOM = 8;
/** A zoom within this of fit is fit. */
const SNAP = 1e-3;
/** The share of the view a zoomed region develops beyond each edge, for small pans. */
export const REGION_APRON = 1 / 8;

export const FIT: View = { zoom: null, centre: { x: 0.5, y: 0.5 } };

/** Device pixels per frame pixel at which the frame fills the stage. */
export const fitZoom = (stage: Size, frame: Size) => Math.min(stage.width / frame.width, stage.height / frame.height);

export const zoomOf = (view: View, fit: number) => view.zoom ?? fit;

const clampCentre = (centre: Point, zoom: number, stage: Size, frame: Size): Point => {
  const axis = (at: number, view: number, size: number) => {
    const half = view / zoom / size / 2;
    return half >= 0.5 ? 0.5 : Math.min(1 - half, Math.max(half, at));
  };
  return { x: axis(centre.x, stage.width, frame.width), y: axis(centre.y, stage.height, frame.height) };
};

/**
`zoom` (at most MAX_ZOOM; at or below fit, within a hair, fit), keeping the frame point under `at`
(stage device pixels) still. Unlike Fotufilm's viewer, never smaller than fit.
*/
export const zoomedTo = (view: View, zoom: number, at: Point, stage: Size, frame: Size): View => {
  const fit = fitZoom(stage, frame);
  const next = Math.min(MAX_ZOOM, zoom);
  if (next <= fit * (1 + SNAP)) {
    return FIT;
  }
  const point = framePoint(view, at, stage, frame);
  // The point stays under `at`: centre = point - (at - stage centre) / zoom.
  const centre = {
    x: point.x - (at.x - stage.width / 2) / next / frame.width,
    y: point.y - (at.y - stage.height / 2) / next / frame.height,
  };
  return { zoom: next, centre: clampCentre(centre, next, stage, frame) };
};

/** The frame point (fractions) under `at`, stage device pixels. */
export const framePoint = (view: View, at: Point, stage: Size, frame: Size): Point => {
  const zoom = zoomOf(view, fitZoom(stage, frame));
  const centre = view.zoom === null ? FIT.centre : view.centre;
  return {
    x: centre.x + (at.x - stage.width / 2) / zoom / frame.width,
    y: centre.y + (at.y - stage.height / 2) / zoom / frame.height,
  };
};

/** The next zoom step in `direction` from the view's zoom; past fit going out, fit. */
export const stepped = (view: View, direction: 1 | -1, stage: Size, frame: Size): View => {
  const fit = fitZoom(stage, frame);
  const current = zoomOf(view, fit);
  const next =
    direction > 0
      ? (ZOOM_STEPS.find((step) => step > current * (1 + SNAP)) ?? MAX_ZOOM)
      : (ZOOM_STEPS.findLast((step) => step < current * (1 - SNAP)) ?? fit);
  return zoomedTo(view, next, { x: stage.width / 2, y: stage.height / 2 }, stage, frame);
};

/** A click: fit goes to 100% centred on the clicked point; any zoom goes back to fit. */
export const toggled = (view: View, at: Point, stage: Size, frame: Size): View => {
  if (view.zoom !== null) {
    return FIT;
  }
  if (fitZoom(stage, frame) >= 1) {
    return FIT;
  }
  return { zoom: 1, centre: clampCentre(framePoint(view, at, stage, frame), 1, stage, frame) };
};

/** Moved by a drag of `dx`, `dy` stage device pixels: the frame follows the pointer. */
export const panned = (view: View, dx: number, dy: number, stage: Size, frame: Size): View => {
  if (view.zoom === null) {
    return view;
  }
  const centre = { x: view.centre.x - dx / view.zoom / frame.width, y: view.centre.y - dy / view.zoom / frame.height };
  return { zoom: view.zoom, centre: clampCentre(centre, view.zoom, stage, frame) };
};

/** Where the frame's top-left corner lands in the stage, and its size there, in stage device pixels. */
export const placement = (view: View, stage: Size, frame: Size) => {
  const zoom = zoomOf(view, fitZoom(stage, frame));
  const centre = view.zoom === null ? FIT.centre : view.centre;
  return {
    left: stage.width / 2 - centre.x * frame.width * zoom,
    top: stage.height / 2 - centre.y * frame.height * zoom,
    width: frame.width * zoom,
    height: frame.height * zoom,
  };
};

/**
The region a zoomed view develops, in the frame at `scale` (min(zoom, 1)): what the stage shows and
REGION_APRON of it beyond each edge, within the frame. Null at fit.
*/
export const viewRegion = (view: View, stage: Size, frame: Size): { region: Region; scale: number } | null => {
  if (view.zoom === null) {
    return null;
  }
  const scale = Math.min(view.zoom, 1);
  const width = Math.max(1, Math.round(frame.width * scale));
  const height = Math.max(1, Math.round(frame.height * scale));
  const shown = { width: stage.width / view.zoom, height: stage.height / view.zoom };
  const apron = { x: shown.width * REGION_APRON, y: shown.height * REGION_APRON };
  const left = (view.centre.x * frame.width - shown.width / 2 - apron.x) * scale;
  const top = (view.centre.y * frame.height - shown.height / 2 - apron.y) * scale;
  const right = (view.centre.x * frame.width + shown.width / 2 + apron.x) * scale;
  const bottom = (view.centre.y * frame.height + shown.height / 2 + apron.y) * scale;
  const x = Math.max(0, Math.floor(left));
  const y = Math.max(0, Math.floor(top));
  return {
    region: { x, y, width: Math.min(width, Math.ceil(right)) - x, height: Math.min(height, Math.ceil(bottom)) - y },
    scale,
  };
};

/** A press shorter than this that moves less than PRESS_SLOP is a click. */
export const CLICK_MS = 250;
/** A press held this long without moving compares. */
export const HOLD_MS = 250;
/** CSS pixels a press may move and still be a click or a hold. */
export const PRESS_SLOP = 4;

export type Press = 'click' | 'hold' | 'drag';

/** What a press was, from how long it lasted and how far it moved, in CSS pixels. */
export const pressKind = (milliseconds: number, moved: number): Press =>
  moved >= PRESS_SLOP ? 'drag' : milliseconds < CLICK_MS ? 'click' : 'hold';
