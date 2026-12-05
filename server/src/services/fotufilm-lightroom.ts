// Immich fork: where an original's Lightroom edits are. Lightroom leaves them in sidecars whose names
// do not always match the original's (a virtual copy's `X-2.xmp` beside `X.NEF`; `IMG_N.xmp` kept
// when the raw was renamed `IMG_N-2.CR2`), and inside DNG, JPEG and TIFF files. The sidecar's
// `crs:RawFileName` says which file it was written for; when that file is gone, the `-N` suffix is
// stripped from both names to match them.
import { crsDigest, isLightroomEdit, parseCrs, type CrsSettings } from '@immich/edit-model';
import { extname, parse } from 'node:path';

export type LightroomSourceKind = 'sidecar' | 'embedded';

/** One Lightroom edit of an original, as found. `source` names where: a sidecar's or the original's file name. */
export type LightroomSource = { source: string; kind: LightroomSourceKind; settings: CrsSettings; digest: string };

/** Files whose own XMP may hold a Lightroom edit. Never a PSD: Photoshop's settings there are not Lightroom's. */
const EMBEDDED = new Set(['.dng', '.jpg', '.jpeg', '.tif', '.tiff']);

const lower = (name: string) => name.toLowerCase();
const stemOf = (name: string) => parse(name).name;
/** A name's stem without a trailing `-N`, Lightroom's suffix for a virtual copy or a renamed file. */
const baseOf = (stem: string) => stem.replace(/-\d+$/, '');
const isSidecar = (name: string) => lower(extname(name)) === '.xmp';

export const canHoldEmbeddedEdit = (originalName: string) => EMBEDDED.has(lower(extname(originalName)));

/** The sidecars in a folder that might hold a Lightroom edit of the original, by name alone. */
export const candidateSidecars = (originalName: string, folder: string[]) => {
  const stem = lower(stemOf(originalName));
  return folder.filter((name) => {
    if (!isSidecar(name)) {
      return false;
    }
    const sidecarStem = lower(stemOf(name));
    return sidecarStem === stem || sidecarStem === lower(originalName) || baseOf(sidecarStem) === baseOf(stem);
  });
};

/**
Whether a sidecar's Lightroom edit is of this original. `rawFileName` is its `crs:RawFileName`,
which wins when it names this original or another file in the folder.
*/
export const sidecarBelongsTo = (
  originalName: string,
  sidecarName: string,
  rawFileName: string | undefined,
  folder: string[],
) => {
  const names = new Set(folder.map((name) => lower(name)));
  const stem = lower(stemOf(originalName));
  const sidecarStem = lower(stemOf(sidecarName));
  if (sidecarStem === stem || sidecarStem === lower(originalName)) {
    // The stem's own sidecar, unless Lightroom wrote it for another file that is here.
    return !rawFileName || lower(rawFileName) === lower(originalName) || !names.has(lower(rawFileName));
  }
  if (rawFileName && lower(rawFileName) === lower(originalName)) {
    return true;
  }
  if (rawFileName && names.has(lower(rawFileName))) {
    return false;
  }
  // A mismatched name: `-N` stripped from both, the same file type, and no other original of its own.
  const sameType = !rawFileName || lower(extname(rawFileName)) === lower(extname(originalName));
  const hasOwnOriginal = folder.some((name) => !isSidecar(name) && lower(stemOf(name)) === sidecarStem);
  return sameType && !hasOwnOriginal && baseOf(sidecarStem) === baseOf(stem);
};

/** A Lightroom edit from XMP text, or undefined when there is none (or the XMP is not well-formed). */
export const lightroomSourceOf = (
  source: string,
  kind: LightroomSourceKind,
  xmp: string,
): LightroomSource | undefined => {
  let settings: CrsSettings | null;
  try {
    settings = parseCrs(xmp);
  } catch {
    return undefined;
  }
  if (!isLightroomEdit(settings)) {
    return undefined;
  }
  return { source, kind, settings, digest: crsDigest(settings) };
};

/**
Which Lightroom edit is new: one whose digest differs from the last seen for its source. Without a
record (a rebuilt database), the digests imported into the original's saved edits stand in, as
the sidecar keeps them.
*/
export const isChangedInLightroom = (
  { source, digest }: Pick<LightroomSource, 'source' | 'digest'>,
  seen: Record<string, string>,
  imported: string[],
) => {
  if (seen[source] !== undefined) {
    return seen[source] !== digest;
  }
  return imported.length > 0 && !imported.includes(digest);
};
