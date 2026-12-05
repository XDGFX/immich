// A Lightroom edit's identity: a digest of its `crs:` settings, stored on an edit imported from it
// (`importedFrom`), so a later change in Lightroom can be noticed.
import type { CrsSettings, XmpValue } from './crs.js';

/** JSON with every struct's fields sorted, so field order never changes the digest. */
const canonical = (value: XmpValue): string => {
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonical(item)).join(',')}]`;
  }
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
    .join(',')}}`;
};

/** Settings that change without the look changing: Lightroom's own version, and the file's name. */
const NOT_THE_LOOK = new Set(['Version', 'RawFileName']);

const FNV_OFFSET = 0xcb_f2_9c_e4_84_22_23_25n;
const FNV_PRIME = 0x1_00_00_00_01_b3n;
const MASK = (1n << 64n) - 1n;

/** 64-bit FNV-1a over the UTF-16 code units of a string, as 16 hex digits. */
const fnv1a64 = (text: string) => {
  let hash = FNV_OFFSET;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    hash = ((hash ^ BigInt(unit & 0xff)) * FNV_PRIME) & MASK;
    hash = ((hash ^ BigInt(unit >> 8)) * FNV_PRIME) & MASK;
  }
  return hash.toString(16).padStart(16, '0');
};

/**
 * The digest of a Lightroom edit: the same for the same settings however Lightroom laid them out
 * (attribute or element, any order), different when any setting that makes the look changes.
 */
export const crsDigest = ({ values, lists, structs }: CrsSettings) => {
  const lines = [
    ...Object.entries(values)
      .filter(([key]) => !NOT_THE_LOOK.has(key))
      .map(([key, value]) => `${key}=${value}`),
    ...Object.entries(lists)
      .filter(([key]) => !(key in structs))
      .map(([key, items]) => `${key}[]=${items.join('\u001F')}`),
    ...Object.entries(structs).map(([key, items]) => `${key}{}=${canonical(items)}`),
  ].sort();
  return `crs-${fnv1a64(lines.join('\n'))}`;
};
