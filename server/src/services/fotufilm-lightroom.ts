// Immich fork: where an original's Lightroom edits are. Lightroom leaves them in sidecars whose names
// do not always match the original's (a virtual copy's `X-2.xmp` beside `X.NEF`; `IMG_N.xmp` kept
// when the raw was renamed `IMG_N-2.CR2`), and inside DNG, JPEG and TIFF files. The sidecar's
// `crs:RawFileName` says which file it was written for; when that file is gone, the `-N` suffix is
// stripped from both names to match them.
import { crsDigest, isLightroomEdit, parseCrs, type CrsSettings, type ImportContext } from '@immich/edit-model';
import { basename, dirname, extname, join, parse } from 'node:path';
import type { FotufilmRenderRepository } from 'src/repositories/fotufilm-render.repository.js';
import type { LoggingRepository } from 'src/repositories/logging.repository.js';
import type { MetadataRepository } from 'src/repositories/metadata.repository.js';
import type { StorageRepository } from 'src/repositories/storage.repository.js';
import { mimeTypes } from 'src/utils/mime-types.js';

export type LightroomSourceKind = 'sidecar' | 'embedded';

/** One Lightroom edit of an original, as found. `source` names where: a sidecar's or the original's file name. */
export type LightroomSource = { source: string; kind: LightroomSourceKind; settings: CrsSettings; digest: string };

/** Files whose own XMP may hold a Lightroom edit. Never a PSD: Photoshop's settings there are not Lightroom's. */
const EMBEDDED = new Set(['.dng', '.jpg', '.jpeg', '.tif', '.tiff']);

const lower = (name: string) => name.toLowerCase();
const stemOf = (name: string) => parse(name).name;
/** A name's stem without a trailing `-N`, Lightroom's suffix for a virtual copy or a renamed file. */
/** Whether `name` is `of` with Lightroom's copy suffix: `X-2` of `X`, never `IMG-0014` of `IMG-0013`. */
const isCopyOf = (name: string, of: string) => name.startsWith(`${of}-`) && /^\d+$/.test(name.slice(of.length + 1));
/** The same stem, or one a copy suffix away from the other. */
const related = (a: string, b: string) => a === b || isCopyOf(a, b) || isCopyOf(b, a);
const isSidecar = (name: string) => lower(extname(name)) === '.xmp';

export const canHoldEmbeddedEdit = (originalName: string) => EMBEDDED.has(lower(extname(originalName)));

/** The sidecars in a folder that might hold a Lightroom edit of the original, by name alone. */
export const candidateSidecars = (originalName: string, folder: string[]) => {
  const stem = lower(stemOf(originalName));
  return folder.filter((name) => {
    const sidecarStem = lower(stemOf(name));
    return isSidecar(name) && (sidecarStem === lower(originalName) || related(sidecarStem, stem));
  });
};

/**
Whether a sidecar's Lightroom edit is of this original. `rawFileName` is its `crs:RawFileName`:
when it names this original, yes; another file that is here, no; a file that is gone, only when it
agrees with the original (the same type, and the same stem or one a copy suffix away).
*/
export const sidecarBelongsTo = (
  originalName: string,
  sidecarName: string,
  rawFileName: string | undefined,
  folder: string[],
) => {
  const stem = lower(stemOf(originalName));
  const sidecarStem = lower(stemOf(sidecarName));
  if (sidecarStem !== lower(originalName) && !related(sidecarStem, stem)) {
    return false;
  }
  if (rawFileName) {
    const named = lower(rawFileName);
    if (named === lower(originalName)) {
      return true;
    }
    if (folder.some((name) => lower(name) === named)) {
      return false;
    }
    return lower(extname(named)) === lower(extname(originalName)) && related(lower(stemOf(named)), stem);
  }
  if (sidecarStem === stem || sidecarStem === lower(originalName)) {
    return true;
  }
  // A copy-suffixed sidecar with no file named: not one that has an original of its own.
  return folder.every((name) => isSidecar(name) || lower(stemOf(name)) !== sidecarStem);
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

type SourceReaders = {
  storage: Pick<StorageRepository, 'readdir' | 'checkFileExists' | 'readFile'>;
  metadata: Pick<MetadataRepository, 'readXmpPacket'>;
  logger: Pick<LoggingRepository, 'warn'>;
};

/**
What the importer needs to know of an original, all of it from immich-render, as the editor imports
with (Darkroom.svelte): a server import and the editor's then make the same edit. The camera
orientation is the one immich-render's decode applied, never Immich's stored one, which a sidecar's
`tiff:Orientation` overrides.
*/
export const lightroomContext = async (
  render: Pick<FotufilmRenderRepository, 'original'>,
  originalPath: string,
): Promise<ImportContext> => {
  const { asShotWhite, lens, width, height, orientation } = await render.original(originalPath);
  return {
    raw: mimeTypes.isRaw(originalPath),
    asShotWhite,
    lens,
    photo: { width, height },
    cameraOrientation: orientation,
  };
};

/** The original's folder or its own XMP could not be read: whether it has a Lightroom edit is unknown. */
export class LightroomSourceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'LightroomSourceError';
  }
}

/**
Every Lightroom edit of an original: sidecars matched by name or `crs:RawFileName`, then the XMP
inside a DNG, JPEG or TIFF. Derived on each request, never cached: the files are the truth. With `strict`,
a folder or XMP that cannot be read throws `LightroomSourceError` instead of counting as no edit.
*/
export const findLightroomSources = async (
  { storage, metadata, logger }: SourceReaders,
  originalPath: string,
  { strict = false } = {},
): Promise<LightroomSource[]> => {
  const folder = dirname(originalPath);
  const name = basename(originalPath);
  let names: string[];
  try {
    names = await storage.readdir(folder);
  } catch (error) {
    if (strict) {
      throw new LightroomSourceError(`Cannot list ${folder} for Lightroom sidecars: ${error}`, { cause: error });
    }
    logger.warn(`Cannot list ${folder} for Lightroom sidecars: ${error}`);
    return [];
  }

  const sources: LightroomSource[] = [];
  for (const sidecar of candidateSidecars(name, names).sort()) {
    const path = join(folder, sidecar);
    let buffer: Buffer | undefined;
    try {
      buffer = (await storage.checkFileExists(path)) ? await storage.readFile(path) : undefined;
    } catch (error) {
      throw new LightroomSourceError(`Cannot read ${path}: ${error}`, { cause: error });
    }
    const text = buffer?.toString('utf8');
    const found = text === undefined ? undefined : lightroomSourceOf(sidecar, 'sidecar', text);
    if (found && sidecarBelongsTo(name, sidecar, found.settings.values.RawFileName, names)) {
      sources.push(found);
    }
  }

  if (canHoldEmbeddedEdit(name)) {
    let xmp: string | undefined;
    try {
      xmp = await metadata.readXmpPacket(originalPath, { strict });
    } catch (error) {
      throw new LightroomSourceError(`Cannot read the XMP in ${originalPath}: ${error}`, { cause: error });
    }
    const found = xmp === undefined ? undefined : lightroomSourceOf(name, 'embedded', xmp);
    if (found) {
      sources.push(found);
    }
  }
  return sources;
};
