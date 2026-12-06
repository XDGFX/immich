// Lightroom's crop and turns as the edit's crop part (ADR 0003). Lightroom states its crop as two
// opposite corners of the image in the sensor's orientation, before any EXIF orientation; ours are of
// the turned photograph. So each corner is turned by the orientation Lightroom shows (its sidecar's
// `tiff:Orientation`, else the camera's), and a mirror reverses the angle's sense. Turns made in
// Lightroom, the part of that orientation beyond the camera's, become the part's turns and mirror.
import { PART_SCHEMAS, type Parts } from '../edit.js';
import { turnPoint, turnsAfter, turnsOf } from '../orientation.js';
import type { CrsSettings } from './crs.js';
import type { ImportFlag } from './import.js';

/** Lightroom's crop settings and the crop part's fields they copy onto. */
export const CROP_FIELDS = {
  CropLeft: 'left',
  CropTop: 'top',
  CropRight: 'right',
  CropBottom: 'bottom',
  CropAngle: 'angle',
} as const;

type CropKey = keyof typeof CROP_FIELDS;

/** The flag's name for the turns Lightroom adds to the camera's orientation. */
export const ORIENTATION_SETTING = 'tiff:Orientation';

/**
 * Sets `parts.crop` from a Lightroom edit; one flag per crop setting it holds. `cameraOrientation` is
 * the original's own EXIF orientation; unknown, Lightroom's orientation is taken to be the camera's.
 */
export const importCrop = (
  settings: CrsSettings,
  parts: Parts,
  cameraOrientation: number | null = null,
): ImportFlag[] => {
  const shown = turnsOf(settings.orientation ?? cameraOrientation);
  const camera = cameraOrientation === null ? shown : turnsOf(cameraOrientation);
  const added = turnsAfter(camera, shown);
  const flags: ImportFlag[] = [];
  if (added.turns !== 0 || added.mirror) {
    parts.crop = { ...parts.crop, quarterTurns: added.turns, mirror: added.mirror };
    flags.push({ setting: ORIENTATION_SETTING, kind: 'exact', reason: { code: 'crop', limitedTo: null } });
  }

  const keys = (Object.keys(CROP_FIELDS) as CropKey[]).filter((key) => settings.values[key] !== undefined);
  const hasCrop = settings.values.HasCrop;
  if (hasCrop === undefined && keys.length === 0) {
    return flags;
  }
  const cropFlags: ImportFlag[] =
    hasCrop === undefined ? [] : [{ setting: 'HasCrop', kind: 'exact', reason: { code: 'crop', limitedTo: null } }];
  if (!/^true$/i.test(hasCrop ?? '')) {
    // Lightroom ignores the corners and angle while the crop is off.
    return [...flags, ...cropFlags, ...keys.map((setting): ImportFlag => ({ setting, kind: 'exact', reason: { code: 'crop-off' } }))];
  }

  const sensor = { left: 0, top: 0, right: 1, bottom: 1, angle: 0 };
  for (const key of keys) {
    const text = settings.values[key]!;
    const value = Number(text.trim().replace(/^\+/, ''));
    if (text.trim() === '' || !Number.isFinite(value)) {
      cropFlags.push({ setting: key, kind: 'dropped', reason: { code: 'not-a-number', value: text } });
      continue;
    }
    const field = CROP_FIELDS[key];
    const { min, max } = PART_SCHEMAS.crop[field];
    sensor[field] = Math.min(max, Math.max(min, value));
    const limited = sensor[field] !== value;
    cropFlags.push({
      setting: key,
      kind: limited ? 'approximated' : 'exact',
      reason: { code: 'crop', limitedTo: limited ? sensor[field] : null },
    });
  }

  // The numbers are two opposite corners (engine/request/README.md, "Version 4: geometry"): corners
  // that meet, or an unturned box with no width or height, enclose nothing, so nothing can render it.
  const meet = sensor.left === sensor.right && sensor.top === sensor.bottom;
  const flat = sensor.angle === 0 && (sensor.left === sensor.right || sensor.top === sensor.bottom);
  if (meet || flat) {
    return [
      ...flags,
      ...cropFlags.map((flag): ImportFlag => ({ ...flag, kind: 'dropped', reason: { code: 'crop-empty' } })),
    ];
  }

  const [left, top] = turnPoint(shown, sensor.left, sensor.top);
  const [right, bottom] = turnPoint(shown, sensor.right, sensor.bottom);
  const angle = shown.mirror ? -sensor.angle || 0 : sensor.angle;
  parts.crop = { ...parts.crop, left, top, right, bottom, angle };
  return [...flags, ...cropFlags];
};
