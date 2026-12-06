// EXIF orientations as the engine's turns: clockwise quarter turns, then a mirror left to right
// (engine/request/README.md, "Version 4: geometry"). Points are fractions of the image.

/** An EXIF orientation (1–8) as clockwise quarter turns, then a mirror left to right. */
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

export type Turns = { turns: number; mirror: boolean };

export const turnsOf = (orientation: number | null | undefined): Turns =>
  ORIENTATION_TURNS[orientation ?? 1] ?? ORIENTATION_TURNS[1];

/** A point of an image, as fractions, once the image is turned and mirrored. */
export const turnPoint = ({ turns, mirror }: Turns, x: number, y: number): [number, number] => {
  const [tx, ty] = [
    [x, y],
    [1 - y, x],
    [1 - x, 1 - y],
    [y, 1 - x],
  ][((turns % 4) + 4) % 4];
  return [mirror ? 1 - tx : tx, ty];
};

/**
 * How Lightroom shows a photograph, and what that adds to the orientation the engine's decode
 * applied. `lightroomOrientation` is the sidecar's `tiff:Orientation`, absent when it has none;
 * `cameraOrientation` the engine's, null when unknown, and Lightroom's is then taken as the camera's.
 * Lightroom's crop corners and mask positions are of the sensor's image: `shown` turns both into the
 * photograph as Lightroom shows it, and `added` is the crop part's own turns and mirror.
 */
export const lightroomTurns = (
  lightroomOrientation: number | undefined,
  cameraOrientation: number | null,
): { shown: Turns; added: Turns } => {
  const shown = turnsOf(lightroomOrientation ?? cameraOrientation);
  const camera = cameraOrientation === null ? shown : turnsOf(cameraOrientation);
  return { shown, added: turnsAfter(camera, shown) };
};

const PROBES: [number, number][] = [
  [0.1, 0.2],
  [0.7, 0.4],
];

/**
 * The turns that, after `first`, make `total`: what an edit adds to the original's own orientation
 * to show the photograph as `total` shows it.
 */
export const turnsAfter = (first: Turns, total: Turns): Turns => {
  for (const mirror of [false, true]) {
    for (let turns = 0; turns < 4; turns++) {
      const candidate = { turns, mirror };
      const same = PROBES.every(([x, y]) => {
        const [ax, ay] = turnPoint(candidate, ...turnPoint(first, x, y));
        const [bx, by] = turnPoint(total, x, y);
        return Math.abs(ax - bx) < 1e-12 && Math.abs(ay - by) < 1e-12;
      });
      if (same) {
        return candidate;
      }
    }
  }
  return { turns: 0, mirror: false };
};
