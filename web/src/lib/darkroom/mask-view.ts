// Immich fork: masks on screen. A mask is stored in fractions of the turned photograph; the screen
// shows the frame, which the crop cuts and turns out of it. This is the one two-way mapping between
// them, for pointer positions, guides, handles and the overlay. The crop is read as the geometry
// contract's eight numbers, whatever part of the edit holds them.
import {
  WHOLE_PHOTO,
  frameToPhoto,
  photoSizeFor,
  photoToFrame,
  type CropGeometry,
  type PhotoSize,
  type Pt,
} from '@immich/edit-model';

/** The edit's crop; the whole photograph when the edit has none. */
export const cropOf = (edit: { parts: object }): CropGeometry => {
  const crop = (edit.parts as { crop?: Partial<Record<keyof CropGeometry, unknown>> }).crop;
  if (!crop) {
    return WHOLE_PHOTO;
  }
  const number = (key: 'quarterTurns' | 'angle' | 'left' | 'top' | 'right' | 'bottom') => {
    const value = crop[key];
    return typeof value === 'number' ? value : WHOLE_PHOTO[key];
  };
  const flag = (key: 'enabled' | 'mirror') => {
    const value = crop[key];
    return typeof value === 'boolean' ? value : WHOLE_PHOTO[key];
  };
  return {
    enabled: flag('enabled'),
    quarterTurns: number('quarterTurns'),
    mirror: flag('mirror'),
    angle: number('angle'),
    left: number('left'),
    top: number('top'),
    right: number('right'),
    bottom: number('bottom'),
  };
};

/**
 * The frame as it is drawn, `width` × `height` screen pixels, and the turned photograph at that
 * scale. `matrix` takes a point of the turned photograph, in those pixels, to the frame's: an SVG
 * or canvas transform, so shapes are drawn where the model puts them and land where the crop does.
 */
export type MaskView = {
  crop: CropGeometry;
  photo: PhotoSize;
  width: number;
  height: number;
  matrix: [number, number, number, number, number, number];
};

/** Differences of nearly equal numbers, without their float noise: no crop is exactly no transform. */
const tidy = (value: number) => Number(value.toPrecision(12)) + 0;

export const viewFor = (crop: CropGeometry, frame: PhotoSize): MaskView => {
  const photo = photoSizeFor(crop, frame);
  const at = (x: number, y: number) => {
    const point = photoToFrame({ crop, photo }, { x: x / photo.width, y: y / photo.height });
    return { x: point.x * frame.width, y: point.y * frame.height };
  };
  const origin = at(0, 0);
  const alongX = at(1, 0);
  const alongY = at(0, 1);
  return {
    crop,
    photo,
    width: frame.width,
    height: frame.height,
    matrix: [
      tidy(alongX.x - origin.x),
      tidy(alongX.y - origin.y),
      tidy(alongY.x - origin.x),
      tidy(alongY.y - origin.y),
      tidy(origin.x),
      tidy(origin.y),
    ],
  };
};

/** A point of the frame, in screen pixels from its top-left, as fractions of the turned photograph. */
export const screenToPhoto = (view: MaskView, point: Pt): Pt =>
  frameToPhoto(view, { x: point.x / view.width, y: point.y / view.height });

/** A point of the turned photograph, in fractions, in the turned photograph's pixels at screen scale. */
export const photoPixels = (view: MaskView, point: Pt): Pt => ({
  x: point.x * view.photo.width,
  y: point.y * view.photo.height,
});

/** A point of the frame, in screen pixels, in the turned photograph's pixels at screen scale. */
export const screenToPhotoPixels = (view: MaskView, point: Pt): Pt => photoPixels(view, screenToPhoto(view, point));

/** A point of the turned photograph's pixels, as fractions of it. */
export const fractions = (view: MaskView, point: Pt): Pt => ({
  x: point.x / view.photo.width,
  y: point.y / view.photo.height,
});

/** The turned photograph's longer edge at screen scale: what a brush's radius is a fraction of. */
export const longerEdge = (view: MaskView) => Math.max(view.photo.width, view.photo.height);
