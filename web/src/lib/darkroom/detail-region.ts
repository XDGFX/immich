// Immich fork: which part of the full-size render the 1:1 view shows. One pixel of the render is
// one pixel of the screen, so the region is the view's size in device pixels, held inside the frame.
import type { EngineRegion } from '#lib/engine/engine.ts';

/** How long a drag of the view must rest before the 1:1 view renders: a region render is too dear for every move. */
export const LOUPE_PAUSE_MS = 150;
/** The longest a detail change's preview waits for the loupe to draw it first. */
export const LOUPE_FIRST_MS = 1000;

export type Size = { width: number; height: number };
/** A place in the frame, 0–1 across and down. */
export type Centre = { x: number; y: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The region of `frame` a view of `view` device pixels shows around `centre`: whole pixels, inside the frame. */
export const regionAt = (frame: Size, view: Size, centre: Centre): EngineRegion => {
  const width = clamp(Math.round(view.width), 1, frame.width);
  const height = clamp(Math.round(view.height), 1, frame.height);
  return {
    x: clamp(Math.round(centre.x * frame.width - width / 2), 0, frame.width - width),
    y: clamp(Math.round(centre.y * frame.height - height / 2), 0, frame.height - height),
    width,
    height,
  };
};

/** The centre after the view is dragged by (dx, dy) device pixels: the photo follows the pointer. */
export const panned = (frame: Size, region: EngineRegion, dx: number, dy: number): Centre => ({
  x: (clamp(region.x - dx, 0, frame.width - region.width) + region.width / 2) / frame.width,
  y: (clamp(region.y - dy, 0, frame.height - region.height) + region.height / 2) / frame.height,
});
