// Immich fork: the files the fork keeps beside an original (its sidecar and rendered copy), their
// names and timings, and the one guard on every write.
import { SETTLE_IDLE_MS, SETTLE_MAX_MS } from '@immich/edit-model';
import { basename, dirname, join, parse } from 'node:path';
import type { MetadataRepository } from 'src/repositories/metadata.repository.js';
import type { StorageRepository } from 'src/repositories/storage.repository.js';
import { mimeTypes } from 'src/utils/mime-types.js';

/** How often the server looks for settled edits. */
export const SETTLE_CHECK_CRON = '* * * * *';

export const RENDERED_COPY_QUALITY = 92;

/** The XMP `CreatorTool` of every rendered copy, which marks it as one. */
export const RENDERED_COPY_CREATOR_TOOL = 'Immich Fotufilm rendered copy';

/** How many times a settled copy is tried while immich-render cannot be reached, before it waits for the next save. */
export const RENDERED_COPY_ATTEMPTS = 5;

/** Why a rendered copy was not written, besides immich-render's own codes. */
export enum CopyFailureCode {
  /** A file of the copy's name that the fork did not write: it is never replaced or deleted. */
  NotOurs = 'copy-not-ours',
  /** The original's Lightroom edit could not be read, so nothing was decided about its copy. */
  LightroomUnreadable = 'lightroom-unreadable',
  /** Encoding or writing the copy failed (sharp, exiftool, the disk). */
  WriteFailed = 'write-failed',
}

const RENDERED_COPY_SUFFIX = '.edit.jpg';

/** Rendered copies are excluded from every library by this pattern, matched without regard to case. */
export const RENDERED_COPY_EXCLUSION = `**/*${RENDERED_COPY_SUFFIX}`;

/** `P1000123.RW2` → `P1000123.RW2.edit.jpg`, so a raw and its camera JPEG can each have one. */
export const renderedCopyPathFor = (originalPath: string) => `${originalPath}${RENDERED_COPY_SUFFIX}`;

/** The copy is written under this name and renamed over it: a `.tmp` no photo app reads and no scan imports. */
export const renderedCopyTemporaryPathFor = (originalPath: string, uuid: string) =>
  `${renderedCopyPathFor(originalPath)}.${uuid}.tmp`;

export const isRenderedCopyTemporaryOf = (target: string, originalPath: string) => {
  const prefix = `${renderedCopyPathFor(originalPath)}.`.toLowerCase();
  const name = target.toLowerCase();
  return (
    name.startsWith(prefix) &&
    /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.tmp$/.test(name.slice(prefix.length))
  );
};

/** Where an original's edits live: `NAME.xmp` beside a raw, `NAME.ext.xmp` beside anything else. */
export const sidecarPathFor = (originalPath: string) =>
  mimeTypes.isRaw(originalPath)
    ? join(dirname(originalPath), `${parse(originalPath).name}.xmp`)
    : `${originalPath}.xmp`;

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

type FileReaders = {
  storage: Pick<StorageRepository, 'checkFileExists' | 'readdir'>;
  metadata: Pick<MetadataRepository, 'readTags'>;
};

/** Whether a file is a rendered copy the fork wrote: it carries the marker. Unreadable is not ours. */
export const isOurRenderedCopy = async (metadata: Pick<MetadataRepository, 'readTags'>, path: string) => {
  const tags = (await metadata.readTags(path)) as { CreatorTool?: unknown };
  return tags.CreatorTool === RENDERED_COPY_CREATOR_TOOL;
};

/** Deletes an original's rendered copy if it has one the fork wrote; a file of that name it did not write stays. */
export const removeRenderedCopy = async (
  {
    storage,
    metadata,
  }: { storage: Pick<StorageRepository, 'checkFileExists' | 'unlink'>; metadata: FileReaders['metadata'] },
  originalPath: string,
): Promise<'absent' | 'removed' | 'not-ours'> => {
  const copy = renderedCopyPathFor(originalPath);
  assertWriteTarget(copy, originalPath);
  if (!(await storage.checkFileExists(copy))) {
    return 'absent';
  }
  if (!(await isOurRenderedCopy(metadata, copy))) {
    return 'not-ours';
  }
  await storage.unlink(copy);
  return 'removed';
};

const namesIn = async (storage: FileReaders['storage'], folder: string) => {
  try {
    return await storage.readdir(folder);
  } catch {
    return [];
  }
};

/** Temporary copies an interrupted write left beside an original. */
export const staleTemporariesOf = async (storage: FileReaders['storage'], originalPath: string) => {
  const folder = dirname(originalPath);
  const names = await namesIn(storage, folder);
  return names.map((name) => join(folder, name)).filter((path) => isRenderedCopyTemporaryOf(path, originalPath));
};

const isFollowerName = (name: string) => /\.(xmp|edit\.jpg|tmp)$/i.test(name);

/**
Whether `sidecar` is the stem sidecar (`X.xmp`) of another original still in the folder, such as the raw
of a raw+JPEG pair: it is that original's too, so it never goes with this one.
*/
const isSharedStemSidecar = (sidecar: string, originalPath: string, names: string[]) => {
  const stem = parse(originalPath).name.toLowerCase();
  if (dirname(sidecar) !== dirname(originalPath) || basename(sidecar).toLowerCase() !== `${stem}.xmp`) {
    return false;
  }
  const self = basename(originalPath).toLowerCase();
  return names.some(
    (name) => name.toLowerCase() !== self && !isFollowerName(name) && parse(name).name.toLowerCase() === stem,
  );
};

/**
The files that go wherever an original goes: the sidecar Immich tracks for it (`tracked`), the editor's
sidecar, the rendered copy the fork wrote, and any stale temporary copy. A stem sidecar another original
in the folder shares stays, and so does a file of the copy's name the fork did not write.
*/
export const followersOf = async (
  { storage, metadata }: FileReaders,
  originalPath: string,
  { tracked }: { tracked?: string } = {},
): Promise<string[]> => {
  const candidates: string[] = [];
  if (tracked) {
    candidates.push(tracked);
  }
  const sidecar = sidecarPathFor(originalPath);
  if (sidecar !== tracked && (await storage.checkFileExists(sidecar))) {
    candidates.push(sidecar);
  }
  const copy = renderedCopyPathFor(originalPath);
  if ((await storage.checkFileExists(copy)) && (await isOurRenderedCopy(metadata, copy))) {
    candidates.push(copy);
  }
  candidates.push(...(await staleTemporariesOf(storage, originalPath)));

  const stemNamed = candidates.some(
    (file) => basename(file).toLowerCase() === `${parse(originalPath).name.toLowerCase()}.xmp`,
  );
  const names = stemNamed ? await namesIn(storage, dirname(originalPath)) : [];
  return candidates.filter((file) => !isSharedStemSidecar(file, originalPath, names));
};

export type FollowProblem = { file: string; reason: string };

/**
Moves an original's followers after it, never over a file already at the destination. `tracked` (Immich's
sidecar row) is reported moved so its row can follow. Stale temporary copies are deleted rather than
moved. Each follower that cannot move stays where it was and is reported.
*/
export const moveFollowers = async (
  deps: {
    storage: Pick<StorageRepository, 'checkFileExists' | 'readdir' | 'rename' | 'copyFile' | 'unlink'>;
    metadata: FileReaders['metadata'];
  },
  oldOriginal: string,
  newOriginal: string,
  { tracked }: { tracked?: string } = {},
): Promise<{ moved: Map<string, string>; problems: FollowProblem[] }> => {
  const { storage } = deps;
  const moved = new Map<string, string>();
  const problems: FollowProblem[] = [];
  for (const file of await followersOf(deps, oldOriginal, { tracked })) {
    try {
      if (isRenderedCopyTemporaryOf(file, oldOriginal)) {
        await storage.unlink(file);
        continue;
      }
      if (!(await storage.checkFileExists(file))) {
        continue;
      }
      const target = followPath(file, oldOriginal, newOriginal);
      assertWriteTarget(target, newOriginal);
      if (await storage.checkFileExists(target)) {
        problems.push({ file, reason: `${target} is already there` });
        continue;
      }
      await moveFile(storage, file, target);
      moved.set(file, target);
    } catch (error) {
      problems.push({ file, reason: String(error) });
    }
  }
  return { moved, problems };
};

/** A rename, or a copy and delete when the move crosses file systems. */
const moveFile = async (
  storage: Pick<StorageRepository, 'rename' | 'copyFile' | 'unlink'>,
  from: string,
  to: string,
) => {
  try {
    await storage.rename(from, to);
  } catch (error: any) {
    if (error?.code !== 'EXDEV') {
      throw error;
    }
    await storage.copyFile(from, to);
    await storage.unlink(from);
  }
};
