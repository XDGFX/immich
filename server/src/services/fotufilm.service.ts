import {
  CAMERA_PROFILES,
  FORMAT_VERSION,
  PROCESS_VERSION,
  SidecarWriteError,
  isUnedited,
  readSidecar,
  removeOurEdits,
  writeSidecar,
  type Edit,
} from '@immich/edit-model';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, extname, join, parse } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { OnEvent } from 'src/decorators.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import {
  FotufilmEditRenameDto,
  FotufilmEditSaveDto,
  FotufilmEditsResponseDto,
  FotufilmErrorCode,
  FotufilmLightroomSeenDto,
  FotufilmOriginalResponseDto,
} from 'src/dtos/fotufilm.dto.js';
import { AssetFileType, AssetType, JobName, Permission } from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import { RenderError } from 'src/repositories/fotufilm-render.repository.js';
import { BaseService } from 'src/services/base.service.js';
import {
  CopyFailureCode,
  assertWriteTarget,
  removeRenderedCopy,
  renderedCopyPathFor,
  sidecarPathFor,
} from 'src/services/fotufilm-files.js';
import { findLightroomSources, isChangedInLightroom, type LightroomSource } from 'src/services/fotufilm-lightroom.js';

/** A save refused because its sidecar cannot be parsed, naming the sidecar. */
export class FotufilmSidecarUnreadableException extends ConflictException {
  constructor(message: string, sidecarPath: string) {
    super({ message, code: FotufilmErrorCode.SidecarUnreadable, sidecarPath });
  }
}

/** A camera profile immich-render cannot serve for this original: no profiles folder, or none for its camera. */
export class FotufilmProfileUnavailableException extends NotFoundException {
  constructor(message: string) {
    super({ message, code: FotufilmErrorCode.ProfileUnavailable });
  }
}

/** A lens profile immich-render cannot serve: no profiles folder, or no such file in it. */
export class FotufilmLensUnavailableException extends NotFoundException {
  constructor(message: string) {
    super({ message, code: FotufilmErrorCode.LensUnavailable });
  }
}

/** The stem-named sidecar a new `NAME.ext.xmp` would hide from Immich (a raw+JPEG pair's). */
const stemSidecarFor = (originalPath: string) =>
  extname(originalPath) ? join(dirname(originalPath), `${parse(originalPath).name}.xmp`) : undefined;

const currentOf = ({ edits, currentId }: { edits: Edit[]; currentId: string | null }) =>
  edits.find((edit) => edit.id === currentId);

type ImageAsset = { id: string; originalPath: string };
type Edits = { edits: Edit[]; currentId: string | null };
/** What a change to an original's edits is given: the edits its sidecar holds, and whether it has a sidecar. */
type Change = (
  existing: Edit[],
  currentId: string | null,
  sidecar: { exists: boolean },
) => Edits | null | Promise<Edits | null>;

/** What undoing a sync did to one original. */
export type UnsyncResult = 'restored' | 'edited-since' | 'not-synced';

/**
What a sync's save did: saved; nothing, the original's edits having changed since the edit was merged
from them; or nothing, the original holding the sync's edit already.
*/
export type SyncSaveResult = { outcome: 'saved' | 'changed' | 'already'; createdSidecar?: string };

/** A sidecar's text as a digest, to tell later whether anything has written to it since. */
const digestOf = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/**
Reads and writes of each original's sidecar, one at a time and in the order asked for, shared by every
instance in the process (the sync job's too). Across processes, the database's sidecar lock does it.
*/
const writes = new Map<string, Promise<unknown>>();

const serialised = <T>(assetId: string, task: () => Promise<T>): Promise<T> => {
  const previous = writes.get(assetId) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  const settled = next.catch(() => {});
  writes.set(assetId, settled);
  void settled.then(() => {
    if (writes.get(assetId) === settled) {
      writes.delete(assetId);
    }
  });
  return next;
};

/** Immich fork: edits saved to sidecars (ADR 0002), cached in the database, rendered by immich-render. */
@Injectable()
export class FotufilmService extends BaseService {
  async getEdits(auth: AuthDto, id: string): Promise<FotufilmEditsResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetEditGet, ids: [id] });
    const asset = await this.imageAsset(id);
    return this.response(asset);
  }

  /**
  Saves an edit and makes it current. An edit with an id the original already has replaces that
  edit (a second save in one editor session); any other id adds an edit. Saving Camera original (an
  edit that changes nothing) clears the photo's edited state.
  */
  async saveEdit(auth: AuthDto, id: string, { edit }: FotufilmEditSaveDto): Promise<FotufilmEditsResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetEditCreate, ids: [id] });
    const asset = await this.imageAsset(id);
    await this.store(asset, edit);
    return this.response(asset);
  }

  /**
  A sync save (#33's job, which checks access for the whole sync): stored exactly as an editor save,
  so it counts as a save for the rendered copy's settle rules. `edit` was merged from `expected`, the
  original's edits as the job read them; in the one locked step the sidecar is read again, and only
  if it still holds exactly those is `record` given them (the undo snapshot) and the edit written.
  An editor save that came between is never built on blind nor snapshotted late: the job merges again.
  */
  async saveSynced(
    id: string,
    edit: Edit,
    expected: Edits,
    record: (before: Edits) => Promise<void>,
  ): Promise<SyncSaveResult> {
    const asset = await this.imageAsset(id);
    this.assertStorable(edit);
    // Set in the change below, which the compiler does not follow.
    let outcome = 'saved' as SyncSaveResult['outcome'];
    let created = false as boolean;
    const written = await this.writeEdits(asset, async (existing, currentId, sidecar) => {
      if (existing.some((saved) => saved.id === edit.id)) {
        outcome = 'already';
        return null;
      }
      if (!isDeepStrictEqual({ edits: existing, currentId }, expected)) {
        outcome = 'changed';
        return null;
      }
      await record({ edits: existing, currentId });
      created = !sidecar.exists;
      return { edits: [...existing, edit], currentId: edit.id };
    });
    if (outcome !== 'saved') {
      return { outcome };
    }
    await this.afterStore(asset, edit);
    return { outcome, ...(created && written !== undefined ? { createdSidecar: digestOf(written) } : {}) };
  }

  /** An original's edits as its sidecar holds them now (the cached ones when it cannot be read), after any write in progress. */
  async readEdits(id: string): Promise<Edits> {
    const asset = await this.imageAsset(id);
    return this.locked(asset.id, async () =>
      this.editsNow(asset, await this.readText(sidecarPathFor(asset.originalPath))),
    );
  }

  /**
  Undoes a sync on one original: its edit `editId` is removed and the edit current before it is made
  current again, or, with none, the original is left with no edit of ours. An original whose current
  edit is no longer the sync's was edited since, and is left as it is. No other edit is ever removed.
  A sidecar the sync's save created (`before.createdSidecar`, its digest) is removed with its edit
  when nothing has written to it since, so the original is left as it was: with no sidecar of ours.
  */
  async unsync(id: string, editId: string, before: Edits & { createdSidecar?: string }): Promise<UnsyncResult> {
    const asset = await this.imageAsset(id);
    let result = 'not-synced' as UnsyncResult;
    await this.writeEdits(
      asset,
      (existing, currentId) => {
        if (currentId !== editId) {
          result = existing.some((edit) => edit.id === editId) ? 'edited-since' : 'not-synced';
          return null;
        }
        result = 'restored';
        const edits = existing.filter((edit) => edit.id !== editId);
        const restored = edits.find((edit) => edit.id === before.currentId) ?? edits.at(-1);
        return { edits, currentId: restored?.id ?? null };
      },
      { removeIfStill: before.createdSidecar },
    );
    if (result === 'restored') {
      await this.afterWrite(asset, await this.fotufilmEditRepository.getCurrent(asset.id));
    }
    return result;
  }

  private assertStorable(edit: Edit) {
    if (edit.formatVersion !== FORMAT_VERSION) {
      throw new BadRequestException(`Edits are saved in format version ${FORMAT_VERSION}`);
    }
    if (edit.processVersion > PROCESS_VERSION) {
      throw new BadRequestException(
        `Process version ${edit.processVersion} is newer than this server's ${PROCESS_VERSION}`,
      );
    }
  }

  private async store(asset: ImageAsset, edit: Edit): Promise<void> {
    this.assertStorable(edit);
    await this.writeEdits(asset, (existing) => ({
      edits: existing.some((saved) => saved.id === edit.id)
        ? existing.map((saved) => (saved.id === edit.id ? edit : saved))
        : [...existing, edit],
      currentId: edit.id,
    }));
    await this.afterStore(asset, edit);
  }

  /** What follows a save of `edit` as the current edit. */
  private async afterStore(asset: ImageAsset, edit: Edit): Promise<void> {
    await this.afterWrite(asset, edit);

    if (edit.importedFrom === null) {
      return;
    }
    // A Lightroom edit saved as it is now has been seen. Any other source keeps its mark: only
    // picking a Lightroom edit clears it, and an older import saved again sees nothing new.
    const sources = await this.lightroomSources(asset);
    const imported = sources.find((source) => source.digest === edit.importedFrom);
    if (imported) {
      await this.fotufilmEditRepository.setLightroomSeen(asset.id, { [imported.source]: imported.digest });
    }
  }

  /** What follows a change of the current edit: Immich's edited state, the edited files and the rendered copy. */
  private async afterWrite(asset: ImageAsset, current: Edit | undefined) {
    const { id } = asset;
    const unedited = current === undefined || isUnedited(current);
    await this.assetRepository.update({ id, isEdited: !unedited });
    // A failure was for the edit this save replaces. Cleared before queueing, so the render's own
    // failure is never overwritten.
    await this.fotufilmEditRepository.setRenderFailure(id, null);
    await this.jobRepository.queue({ name: JobName.AssetEditThumbnailGeneration, data: { id } });

    // The rendered copy waits for the edit to settle, except after a revert: then it goes at once.
    if (unedited) {
      const removed = await removeRenderedCopy(
        { storage: this.storageRepository, metadata: this.metadataRepository },
        asset.originalPath,
      );
      await this.fotufilmEditRepository.markSaved(id, new Date(), { copyDone: true });
      if (removed === 'not-ours') {
        await this.fotufilmEditRepository.setCopyFailure(id, {
          code: CopyFailureCode.NotOurs,
          message: `${renderedCopyPathFor(asset.originalPath)} was not written by Immich, so it is left as it is`,
        });
      }
    } else {
      await this.fotufilmEditRepository.markSaved(id, new Date());
    }
  }

  /** Renames a saved edit, in its sidecar. Which edit is current does not change. */
  async renameEdit(
    auth: AuthDto,
    id: string,
    editId: string,
    { name }: FotufilmEditRenameDto,
  ): Promise<FotufilmEditsResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetEditCreate, ids: [id] });
    const asset = await this.imageAsset(id);
    await this.writeEdits(asset, (existing, currentId) => {
      if (existing.every((edit) => edit.id !== editId)) {
        throw new BadRequestException(`The original has no edit ${editId}`);
      }
      return {
        edits: existing.map((edit) => (edit.id === editId ? { ...edit, name } : edit)),
        currentId: currentId ?? editId,
      };
    });
    return this.response(asset);
  }

  /**
  Clears the "new" mark of a Lightroom edit: its digest as it is now is remembered as seen. The
  database alone remembers it; the sidecar is not written.
  */
  async acknowledgeLightroom(
    auth: AuthDto,
    id: string,
    { source }: FotufilmLightroomSeenDto,
  ): Promise<FotufilmEditsResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetEditCreate, ids: [id] });
    const asset = await this.imageAsset(id);
    const sources = await this.lightroomSources(asset);
    const found = sources.find((item) => item.source === source);
    if (!found) {
      throw new BadRequestException(`No Lightroom edit in ${source}`);
    }
    await this.fotufilmEditRepository.setLightroomSeen(id, { [source]: found.digest });
    return this.response(asset);
  }

  /**
  What immich-render knows of the original: its photograph's size and the orientation its decode
  applied, which crop mode and the Lightroom import place things by; its as-shot white, which the
  import converts white balance with; its lens; and Adobe's camera profiles it can render for it.
  When immich-render cannot be asked, there are none, and `problem` says why.
  */
  async getOriginal(auth: AuthDto, id: string): Promise<FotufilmOriginalResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [id] });
    const asset = await this.imageAsset(id);
    try {
      const { width, height, orientation, asShotWhite, cameraProfiles, lens } =
        await this.fotufilmRenderRepository.original(asset.originalPath);
      return {
        width,
        height,
        orientation,
        asShotWhite,
        cameraProfiles: cameraProfiles.filter((name) => (CAMERA_PROFILES as readonly string[]).includes(name)),
        lens,
        problem: null,
      };
    } catch (error) {
      if (!(error instanceof RenderError)) {
        throw error;
      }
      return {
        width: null,
        height: null,
        orientation: null,
        asShotWhite: null,
        cameraProfiles: [],
        lens: null,
        problem: { code: error.code, message: error.detail },
      };
    }
  }

  /** One of Adobe's lens profiles from the profiles folder, for the browser engine, through immich-render. */
  async getLensProfile(auth: AuthDto, id: string, profile: { file?: string; digest?: string }): Promise<Buffer> {
    await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [id] });
    const asset = await this.imageAsset(id);
    try {
      return await this.fotufilmRenderRepository.lensProfile(asset.originalPath, profile);
    } catch (error) {
      if (error instanceof RenderError) {
        throw new FotufilmLensUnavailableException(
          `The lens profile ${profile.file ?? profile.digest} is not available: ${error.message}`,
        );
      }
      throw error;
    }
  }

  /** One of Adobe's camera profiles for an original, for the browser engine, through immich-render. */
  async getCameraProfile(auth: AuthDto, id: string, name: string): Promise<Buffer> {
    await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [id] });
    const asset = await this.imageAsset(id);
    if (!(CAMERA_PROFILES as readonly string[]).includes(name)) {
      throw new BadRequestException(`${name} is not one of Adobe's camera profiles the editor uses`);
    }
    try {
      return await this.fotufilmRenderRepository.profile(asset.originalPath, name);
    } catch (error) {
      if (error instanceof RenderError) {
        throw new FotufilmProfileUnavailableException(`${name} is not available for this original: ${error.message}`);
      }
      throw error;
    }
  }

  @OnEvent({ name: 'AssetMetadataExtracted' })
  async onAssetMetadataExtracted({ assetId }: ArgOf<'AssetMetadataExtracted'>) {
    await this.refresh(assetId);
  }

  /** A library scan re-reads every sidecar that changed since it was last read, and every uncached one. */
  @OnEvent({ name: 'JobSuccess' })
  async onJobSuccess({ job }: ArgOf<'JobSuccess'>) {
    if (job.name !== JobName.LibrarySyncAssets) {
      return;
    }
    for (const assetId of job.data.assetIds) {
      await this.refresh(assetId, { onlyIfChanged: true });
    }
  }

  /** Brings the cache in line with the original's sidecar, which is the truth. */
  async refresh(assetId: string, { onlyIfChanged = false } = {}) {
    const asset = await this.assetRepository.getById(assetId);
    if (!asset || asset.type !== AssetType.Image) {
      return;
    }
    const sidecarPath = sidecarPathFor(asset.originalPath);
    const modifiedAt = await this.modifiedAt(sidecarPath);
    const state = await this.fotufilmEditRepository.getState(assetId);
    if (!modifiedAt && !state) {
      return;
    }
    if (onlyIfChanged && state && state.sidecarModifiedAt?.getTime() === modifiedAt?.getTime()) {
      return;
    }

    const cached = await this.fotufilmEditRepository.getEdits(assetId);
    const text = modifiedAt ? await this.readText(sidecarPath) : undefined;
    const read = text === undefined ? ({ kind: 'none' } as const) : readSidecar(text);

    if (read.kind === 'unreadable') {
      this.logger.warn(`Keeping the cached edits of ${asset.originalPath}: ${read.reason}`);
      await this.fotufilmEditRepository.setState(assetId, {
        unreadableReason: read.reason,
        sidecarModifiedAt: modifiedAt,
      });
      return;
    }

    const fresh =
      read.kind === 'edits' ? { edits: read.edits, currentId: read.currentId } : { edits: [], currentId: null };
    await this.fotufilmEditRepository.replaceAll(assetId, fresh);
    await this.fotufilmEditRepository.setState(assetId, { unreadableReason: null, sidecarModifiedAt: modifiedAt });

    const before = currentOf(cached);
    const after = currentOf(fresh);
    if (isDeepStrictEqual(before, after)) {
      return;
    }
    const edited = after !== undefined && !isUnedited(after);
    if (edited || (before !== undefined && !isUnedited(before))) {
      await this.assetRepository.update({ id: assetId, isEdited: edited });
    }
    await this.jobRepository.queue({ name: JobName.AssetEditThumbnailGeneration, data: { id: assetId } });
  }

  /** Every Lightroom edit of an original, found afresh from its files. */
  lightroomSources(asset: ImageAsset): Promise<LightroomSource[]> {
    return findLightroomSources(
      { storage: this.storageRepository, metadata: this.metadataRepository, logger: this.logger },
      asset.originalPath,
    );
  }

  /**
  Writes an original's edits to its stem-named sidecar, never into the original or another file:
  `change` gets the edits the sidecar holds (or the cached ones when it cannot be read) and returns
  what to write: no edits (and no current one) take every `ff:` property out, and null writes nothing.
  Resolves to the sidecar's text as written, when it was. With `removeIfStill`, a sidecar left with
  no edit of ours whose text is still of that digest is removed instead of rewritten.
  */
  private writeEdits(
    asset: ImageAsset,
    change: Change,
    options: { removeIfStill?: string } = {},
  ): Promise<string | undefined> {
    // One write at a time per original: each reads what the last one wrote.
    return this.locked(asset.id, () => this.writeEditsNow(asset, change, options));
  }

  /** One reader-and-writer of an original's sidecar at a time: in this process in the order asked, and across processes. */
  private locked<T>(assetId: string, task: () => Promise<T>): Promise<T> {
    return serialised(assetId, () => this.fotufilmEditRepository.withSidecarLock(assetId, task));
  }

  /** The sidecar's edits, or the cached ones when it cannot be read: an unreadable sidecar keeps them. */
  private async editsNow(asset: ImageAsset, host?: string): Promise<Edits> {
    const read = host === undefined ? ({ kind: 'none' } as const) : readSidecar(host);
    if (read.kind === 'edits') {
      return { edits: read.edits, currentId: read.currentId };
    }
    if (read.kind === 'none') {
      return { edits: [], currentId: null };
    }
    return this.fotufilmEditRepository.getEdits(asset.id);
  }

  private async writeEditsNow(
    asset: ImageAsset,
    change: Change,
    { removeIfStill }: { removeIfStill?: string },
  ): Promise<string | undefined> {
    const sidecarPath = sidecarPathFor(asset.originalPath);
    const host = await this.readText(sidecarPath);
    const existing = await this.editsNow(asset, host);
    const changed = await change(existing.edits, existing.currentId, { exists: host !== undefined });
    if (!changed) {
      return;
    }
    const { edits, currentId } = changed;

    if (host !== undefined && currentId === null && edits.length === 0 && digestOf(host) === removeIfStill) {
      // Ours alone, and as we wrote it: the original had no sidecar, and has none again.
      assertWriteTarget(sidecarPath, asset.originalPath);
      await this.storageRepository.unlink(sidecarPath);
      await this.fotufilmEditRepository.replaceAll(asset.id, { edits, currentId });
      await this.fotufilmEditRepository.setState(asset.id, { unreadableReason: null, sidecarModifiedAt: null });
      // Immich forgets the file, and looks again for the sidecar it hid (a stem-named one).
      await this.assetRepository.deleteFile({ assetId: asset.id, type: AssetFileType.Sidecar });
      await this.jobRepository.queue({ name: JobName.SidecarCheck, data: { id: asset.id } });
      return;
    }

    let text: string | undefined;
    try {
      const stem = stemSidecarFor(asset.originalPath);
      const seed = host === undefined && stem && stem !== sidecarPath ? await this.readText(stem) : undefined;
      if (currentId !== null) {
        text = writeSidecar(host, { edits, currentId }, { seed });
      } else if (host !== undefined) {
        text = removeOurEdits(host);
      }
    } catch (error) {
      if (error instanceof SidecarWriteError) {
        // Never destroy what we cannot parse: the cached edit stays, and the photo is flagged.
        const reason = `The sidecar ${sidecarPath} is not well-formed XML, so it was not written: ${error.message}`;
        await this.fotufilmEditRepository.setState(asset.id, {
          unreadableReason: reason,
          sidecarModifiedAt: await this.modifiedAt(sidecarPath),
        });
        throw new FotufilmSidecarUnreadableException(reason, sidecarPath);
      }
      throw error;
    }
    if (text === undefined) {
      // No sidecar, and nothing of ours to put in one.
      await this.fotufilmEditRepository.replaceAll(asset.id, { edits, currentId });
      return;
    }
    await this.replaceFile(sidecarPath, asset.originalPath, Buffer.from(text, 'utf8'));

    await this.fotufilmEditRepository.replaceAll(asset.id, { edits, currentId });
    await this.fotufilmEditRepository.setState(asset.id, {
      unreadableReason: null,
      sidecarModifiedAt: await this.modifiedAt(sidecarPath),
    });

    // Ask Immich to re-read the sidecar: it now holds this original's metadata too.
    await this.assetRepository.upsertFile({ assetId: asset.id, type: AssetFileType.Sidecar, path: sidecarPath });
    await this.jobRepository.queue({ name: JobName.SidecarCheck, data: { id: asset.id } });
    return text;
  }

  /**
  Replaces a sidecar whole: written beside it under a temporary name, then renamed over it, so a
  failed write leaves the sidecar (often Lightroom's own) exactly as it was.
  */
  private async replaceFile(sidecarPath: string, originalPath: string, data: Buffer) {
    const temporary = `${sidecarPath}.${randomUUID()}.tmp`;
    assertWriteTarget(sidecarPath, originalPath);
    assertWriteTarget(temporary, originalPath);
    try {
      await this.storageRepository.createOrOverwriteFile(temporary, data);
      await this.storageRepository.rename(temporary, sidecarPath);
    } catch (error) {
      await this.storageRepository.unlink(temporary).catch(() => {});
      throw error;
    }
  }

  private async imageAsset(id: string): Promise<ImageAsset> {
    const asset = await this.assetRepository.getById(id);
    if (!asset) {
      throw new BadRequestException('Asset not found');
    }
    if (asset.type !== AssetType.Image) {
      throw new BadRequestException('Only images can be edited');
    }
    return asset;
  }

  private async response(asset: ImageAsset): Promise<FotufilmEditsResponseDto> {
    const { edits, currentId } = await this.fotufilmEditRepository.getEdits(asset.id);
    const state = await this.fotufilmEditRepository.getState(asset.id);
    const imported = edits.map((edit) => edit.importedFrom).filter((digest) => digest !== null);
    const seen = state?.lightroomSeen ?? {};
    const sources = await this.lightroomSources(asset);
    const lightroom = sources.map(({ source, kind, settings, digest }) => ({
      source,
      kind,
      digest,
      settings,
      changed: isChangedInLightroom({ source, digest }, seen, imported),
    }));
    return {
      edits,
      currentId,
      unreadableReason: state?.unreadableReason ?? null,
      renderFailure: state?.renderFailure ?? null,
      profileFallback: state?.profileFallback ?? null,
      lensFallback: state?.lensFallback ?? null,
      renderedCopyFailure: state?.copyFailure ?? null,
      renderedCopyProfileFallback: state?.copyProfileFallback ?? null,
      renderedCopyLensFallback: state?.copyLensFallback ?? null,
      followFailure: state?.followFailure ?? null,
      processVersion: PROCESS_VERSION,
      lightroom,
    };
  }

  private async readText(path: string) {
    if (!(await this.storageRepository.checkFileExists(path))) {
      return;
    }
    const buffer = await this.storageRepository.readFile(path);
    return buffer.toString('utf8');
  }

  private async modifiedAt(path: string) {
    try {
      const stats = await this.storageRepository.stat(path);
      return stats.mtime;
    } catch {
      return null;
    }
  }
}
