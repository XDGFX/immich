// Immich fork: the files the fork keeps beside an original (its sidecar and rendered copy), their
// names and timings, and the one guard on every write.
import { dirname, join, parse } from 'node:path';
import type { StorageRepository } from 'src/repositories/storage.repository.js';
import { mimeTypes } from 'src/utils/mime-types.js';

/** An edit has settled once no editor has had its original open for this long since its last save. */
export const SETTLE_IDLE_MS = 5 * 60 * 1000;

/** An edit has settled this long after its last save, even with an editor still open. */
export const SETTLE_MAX_MS = 60 * 60 * 1000;

/** How often the server looks for settled edits. */
export const SETTLE_CHECK_CRON = '* * * * *';

export const RENDERED_COPY_QUALITY = 92;

/** The XMP `CreatorTool` of every rendered copy, which marks it as one. */
export const RENDERED_COPY_CREATOR_TOOL = 'Immich Fotufilm rendered copy';

const RENDERED_COPY_SUFFIX = '.edit.jpg';

/** Rendered copies are excluded from every library by this pattern, matched without regard to case. */
export const RENDERED_COPY_EXCLUSION = `**/*${RENDERED_COPY_SUFFIX}`;

/** `P1000123.RW2` → `P1000123.RW2.edit.jpg`, so a raw and its camera JPEG can each have one. */
export const renderedCopyPathFor = (originalPath: string) => `${originalPath}${RENDERED_COPY_SUFFIX}`;

/** The copy is written under this name and renamed over: it still ends in `.edit.jpg`, so no scan imports it. */
export const renderedCopyTemporaryPathFor = (originalPath: string, uuid: string) =>
  `${originalPath}.${uuid}${RENDERED_COPY_SUFFIX}`;

export const isRenderedCopyTemporaryOf = (target: string, originalPath: string) => {
  const prefix = `${originalPath}.`.toLowerCase();
  const name = target.toLowerCase();
  return (
    name.startsWith(prefix) &&
    /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.edit\.jpg$/.test(name.slice(prefix.length))
  );
};

/** Where an original's edits live: `NAME.xmp` beside a raw, `NAME.ext.xmp` beside anything else. */
export const sidecarPathFor = (originalPath: string) =>
  mimeTypes.isRaw(originalPath)
    ? join(dirname(originalPath), `${parse(originalPath).name}.xmp`)
    : `${originalPath}.xmp`;

/** The files that belong with an original and go wherever it goes: its sidecar and its rendered copy. */
export const followersOf = (originalPath: string) => [sidecarPathFor(originalPath), renderedCopyPathFor(originalPath)];

/**
Where a file named after an original goes when the original moves: `X.RW2.xmp` and `X.RW2.edit.jpg` keep
the original's whole name, `X.xmp` keeps its stem.
*/
export const followPath = (file: string, oldOriginal: string, newOriginal: string) => {
  if (file.startsWith(oldOriginal)) {
    return newOriginal + file.slice(oldOriginal.length);
  }
  const oldStem = join(dirname(oldOriginal), parse(oldOriginal).name);
  if (file.startsWith(oldStem)) {
    return join(dirname(newOriginal), parse(newOriginal).name) + file.slice(oldStem.length);
  }
  return join(dirname(newOriginal), parse(file).base);
};

export class OriginalWriteError extends Error {
  constructor(target: string) {
    super(`Refusing to write ${target}: the editor writes sidecars and rendered copies only, never an original`);
    this.name = 'OriginalWriteError';
  }
}

/**
The one rule for every file the fork writes or deletes: an `.xmp` sidecar (or a sidecar's temporary
copy, renamed over it once written), the original's own rendered copy (or its temporary copy), and
never the original.
*/
export const assertWriteTarget = (target: string, originalPath: string) => {
  const name = target.toLowerCase();
  const sidecar = name.endsWith('.xmp') || /\.xmp\.[\da-f-]{36}\.tmp$/.test(name);
  const copy =
    name === renderedCopyPathFor(originalPath).toLowerCase() || isRenderedCopyTemporaryOf(target, originalPath);
  if (name === originalPath.toLowerCase() || !(sidecar || copy)) {
    throw new OriginalWriteError(target);
  }
};

/**
The cut-offs for an edit to have settled at `now`: its last save is older than `savedBefore`, or older
than `idleBefore` with no editor seen since `idleBefore`.
*/
export const settleCutoffs = (now: Date) => ({
  idleBefore: new Date(now.getTime() - SETTLE_IDLE_MS),
  savedBefore: new Date(now.getTime() - SETTLE_MAX_MS),
});

/** Deletes an original's rendered copy, if it has one. */
export const removeRenderedCopy = async (
  storage: Pick<StorageRepository, 'checkFileExists' | 'unlink'>,
  originalPath: string,
) => {
  const copy = renderedCopyPathFor(originalPath);
  assertWriteTarget(copy, originalPath);
  if (await storage.checkFileExists(copy)) {
    await storage.unlink(copy);
  }
};

/** The followers an original has on disk. */
export const existingFollowersOf = async (
  storage: Pick<StorageRepository, 'checkFileExists'>,
  originalPath: string,
): Promise<string[]> => {
  const found: string[] = [];
  for (const file of followersOf(originalPath)) {
    if (await storage.checkFileExists(file)) {
      found.push(file);
    }
  }
  return found;
};

/**
Moves an original's followers after it: each that exists, but `except` (Immich's own sidecar, which
Immich moves itself). Falls back to copying when the move crosses file systems.
*/
export const moveFollowers = async (
  storage: Pick<StorageRepository, 'checkFileExists' | 'rename' | 'copyFile' | 'unlink'>,
  oldOriginal: string,
  newOriginal: string,
  { except }: { except?: string } = {},
) => {
  for (const file of await existingFollowersOf(storage, oldOriginal)) {
    if (file === except) {
      continue;
    }
    const target = followPath(file, oldOriginal, newOriginal);
    assertWriteTarget(target, newOriginal);
    try {
      await storage.rename(file, target);
    } catch (error: any) {
      if (error?.code !== 'EXDEV') {
        throw error;
      }
      await storage.copyFile(file, target);
      await storage.unlink(file);
    }
  }
};
