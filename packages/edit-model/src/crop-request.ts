// The crop part as the engine's request takes it (engine/request/README.md, "Version 4: geometry").
// The one place for any conversion of sign or space between the edit and the engine: today none,
// both take Lightroom's parameters in the turned photograph.
import { isUncropped } from './crop.js';
import type { CropPart } from './edit.js';

/** The first request version with a `crop` group. */
export const CROP_REQUEST_VERSION = 4;

/**
 * The engine's crop. It applies after lens correction: the quarter turns (clockwise), the mirror
 * (left to right), then the straighten and the crop, in one resample.
 */
export type CropRequest = {
  enabled: boolean;
  quarterTurns: number;
  mirror: boolean;
  angle: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
};

/** The crop for the engine, or null when the part is at its defaults (the whole photograph). */
export const cropRequest = (part: CropPart): CropRequest | null =>
  isUncropped(part)
    ? null
    : {
        enabled: true,
        quarterTurns: part.quarterTurns,
        mirror: part.mirror,
        angle: part.angle,
        left: part.left,
        top: part.top,
        right: part.right,
        bottom: part.bottom,
      };

/** The request's `crop` field for a request of `requestVersion`: absent before version 4 or with no crop. */
export const cropField = (part: CropPart, requestVersion: number): { crop?: CropRequest } => {
  const crop = requestVersion >= CROP_REQUEST_VERSION ? cropRequest(part) : null;
  return crop ? { crop } : {};
};
