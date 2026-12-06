import {
  cropOf,
  fractions,
  longerEdge,
  photoPixels,
  screenToPhoto,
  screenToPhotoPixels,
  viewFor,
} from '#lib/darkroom/mask-view.ts';
import { WHOLE_PHOTO, newEdit, type CropGeometry } from '@immich/edit-model';

const crop = (over: Partial<CropGeometry> = {}): CropGeometry => ({ ...WHOLE_PHOTO, ...over });
/** Applies a view's matrix to a point of the turned photograph's pixels. */
const through = ([a, b, c, d, e, f]: number[], x: number, y: number) => ({
  x: a * x + c * y + e,
  y: b * x + d * y + f,
});

describe('the crop an edit holds', () => {
  it('is the whole photograph for an edit with no crop part', () => {
    expect(cropOf(newEdit({ id: 'e', name: 'e' }))).toEqual(WHOLE_PHOTO);
  });

  it("is the contract's eight numbers, whatever else the part holds, with a missing one at its default", () => {
    const parts = {
      crop: { enabled: true, quarterTurns: 1, mirror: true, angle: 12, left: 0.1, top: 0.2, right: 0.9, ratio: '3:2' },
    };

    expect(cropOf({ parts })).toEqual({
      enabled: true,
      quarterTurns: 1,
      mirror: true,
      angle: 12,
      left: 0.1,
      top: 0.2,
      right: 0.9,
      bottom: 1,
    });
  });
});

describe('the view of a frame on screen', () => {
  it('without a crop, the frame is the photograph: a screen point is its own fraction', () => {
    const view = viewFor(crop(), { width: 600, height: 400 });

    expect(view.photo).toEqual({ width: 600, height: 400 });
    expect(view.matrix).toEqual([1, 0, 0, 1, 0, 0]);
    expect(screenToPhoto(view, { x: 150, y: 300 })).toEqual({ x: 0.25, y: 0.75 });
    expect(longerEdge(view)).toBe(600);
  });

  it('under a crop, the photograph is larger than the frame and the frame shows its cropped part', () => {
    // The right half of a 2:1 photograph fills a 600 × 600 frame: the photograph is 1200 × 600 on screen.
    const view = viewFor(crop({ left: 0.5 }), { width: 600, height: 600 });

    expect(view.photo).toEqual({ width: 1200, height: 600 });
    expect(screenToPhoto(view, { x: 0, y: 0 })).toEqual({ x: 0.5, y: 0 });
    expect(screenToPhoto(view, { x: 300, y: 300 })).toEqual({ x: 0.75, y: 0.5 });
    // The photograph's pixel (600, 0) is the frame's top-left.
    expect(through(view.matrix, 600, 0)).toEqual({ x: 0, y: 0 });
    expect(longerEdge(view)).toBe(1200);
  });

  it('under a straighten, the matrix puts a point of the photograph where the pointer finds it', () => {
    // engine/request/geometry.test.mjs's first reference crop: on 6000 × 4000 its frame is
    // 4622.407460118678 × 2028.139362233075 px about (2700, 2200), turned 10°. Shown at a tenth.
    const frame = { width: 4622.407460118678 * 0.1, height: 2028.139362233075 * 0.1 };
    const view = viewFor(crop({ left: 0.1, top: 0.2, right: 0.8, bottom: 0.9, angle: 10 }), frame);

    expect(view.photo.width).toBeCloseTo(600, 6);
    expect(view.photo.height).toBeCloseTo(400, 6);
    const centre = screenToPhotoPixels(view, { x: frame.width / 2, y: frame.height / 2 });
    expect(centre.x).toBeCloseTo(270, 6);
    expect(centre.y).toBeCloseTo(220, 6);
    // The frame's top-left corner is the crop's (left, top).
    const corner = screenToPhoto(view, { x: 0, y: 0 });
    expect(corner.x).toBeCloseTo(0.1, 9);
    expect(corner.y).toBeCloseTo(0.2, 9);

    for (const screen of [
      { x: 0, y: 0 },
      { x: 431, y: 77 },
      { x: frame.width, y: frame.height },
    ]) {
      const pixels = screenToPhotoPixels(view, screen);
      const back = through(view.matrix, pixels.x, pixels.y);
      expect(back.x).toBeCloseTo(screen.x, 6);
      expect(back.y).toBeCloseTo(screen.y, 6);
      const again = photoPixels(view, fractions(view, pixels));
      expect(again.x).toBeCloseTo(pixels.x, 9);
      expect(again.y).toBeCloseTo(pixels.y, 9);
    }
    // A straighten turns without scaling: the matrix keeps lengths, and undoes the crop's angle.
    const [a, b] = view.matrix;
    expect(Math.hypot(a, b)).toBeCloseTo(1, 9);
    expect(Math.atan2(b, a)).toBeCloseTo((-10 * Math.PI) / 180, 9);
  });

  it('with the crop off and a quarter turn, the frame is the photograph unturned', () => {
    const view = viewFor(crop({ enabled: false, quarterTurns: 1 }), { width: 600, height: 400 });

    expect(view.photo).toEqual({ width: 400, height: 600 });
    // The unturned top-left is the turned photograph's top-right.
    expect(screenToPhoto(view, { x: 0, y: 0 })).toEqual({ x: 1, y: 0 });
  });
});
