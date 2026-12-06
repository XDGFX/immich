// Lightroom's crop as the edit's crop part: a straight copy (ADR 0003). Both take the edges as
// fractions of the turned photograph and Lightroom's CropAngle. Lightroom keeps the user's turns and
// mirror in `tiff:Orientation`, which a `crs:` block does not hold, so they stay at none.
import { PART_SCHEMAS, type Parts } from '../edit.js';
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

/** Sets `parts.crop` from a Lightroom edit; one flag per crop setting it holds. */
export const importCrop = (settings: CrsSettings, parts: Parts): ImportFlag[] => {
  const keys = (Object.keys(CROP_FIELDS) as CropKey[]).filter((key) => settings.values[key] !== undefined);
  const hasCrop = settings.values.HasCrop;
  if (hasCrop === undefined && keys.length === 0) {
    return [];
  }
  const flags: ImportFlag[] = hasCrop === undefined ? [] : [{ setting: 'HasCrop', kind: 'exact', reason: { code: 'crop', limitedTo: null } }];
  if (!/^true$/i.test(hasCrop ?? '')) {
    // Lightroom ignores the edges and angle while the crop is off.
    return [...flags, ...keys.map((setting): ImportFlag => ({ setting, kind: 'exact', reason: { code: 'crop-off' } }))];
  }

  const crop = { ...parts.crop };
  for (const key of keys) {
    const text = settings.values[key]!;
    const value = Number(text.trim().replace(/^\+/, ''));
    if (text.trim() === '' || !Number.isFinite(value)) {
      flags.push({ setting: key, kind: 'dropped', reason: { code: 'not-a-number', value: text } });
      continue;
    }
    const field = CROP_FIELDS[key];
    const { min, max } = PART_SCHEMAS.crop[field];
    crop[field] = Math.min(max, Math.max(min, value));
    const limited = crop[field] !== value;
    flags.push({
      setting: key,
      kind: limited ? 'approximated' : 'exact',
      reason: { code: 'crop', limitedTo: limited ? crop[field] : null },
    });
  }

  if (crop.left >= crop.right || crop.top >= crop.bottom) {
    // Not a rectangle: the whole photograph, as nothing can render it.
    return flags.map((flag): ImportFlag => ({ ...flag, kind: 'dropped', reason: { code: 'crop-empty' } }));
  }
  parts.crop = crop;
  return flags;
};
