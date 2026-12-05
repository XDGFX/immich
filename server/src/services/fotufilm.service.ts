import { FORMAT_VERSION, SidecarWriteError, readSidecar, writeSidecar, type Edit } from '@immich/edit-model';
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { dirname, extname, join, parse } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { OnEvent } from 'src/decorators.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { FotufilmEditSaveDto, FotufilmEditsResponseDto, FotufilmErrorCode } from 'src/dtos/fotufilm.dto.js';
import { AssetFileType, AssetType, JobName, Permission } from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import { BaseService } from 'src/services/base.service.js';
import { mimeTypes } from 'src/utils/mime-types.js';

/** A save refused because its sidecar cannot be parsed, naming the sidecar. */
export class FotufilmSidecarUnreadableException extends ConflictException {
  constructor(message: string, sidecarPath: string) {
    super({ message, code: FotufilmErrorCode.SidecarUnreadable, sidecarPath });
  }
}

/** Where an original's edits live: `NAME.xmp` beside a raw, `NAME.ext.xmp` beside anything else. */
export const sidecarPathFor = (originalPath: string) =>
  mimeTypes.isRaw(originalPath)
    ? join(dirname(originalPath), `${parse(originalPath).name}.xmp`)
    : `${originalPath}.xmp`;

export class OriginalWriteError extends Error {
  constructor(target: string) {
    super(`Refusing to write ${target}: the editor writes sidecars only, never an original`);
    this.name = 'OriginalWriteError';
  }
}

/** The one rule for every file the fork writes: an `.xmp` sidecar, and never the original. */
export const assertSidecarTarget = (target: string, originalPath: string) => {
  if (target.toLowerCase() === originalPath.toLowerCase() || !target.toLowerCase().endsWith('.xmp')) {
    throw new OriginalWriteError(target);
  }
};

/** The stem-named sidecar a new `NAME.ext.xmp` would hide from Immich (a raw+JPEG pair's). */
const stemSidecarFor = (originalPath: string) =>
  extname(originalPath) ? join(dirname(originalPath), `${parse(originalPath).name}.xmp`) : undefined;

const currentOf = ({ edits, currentId }: { edits: Edit[]; currentId: string | null }) =>
  edits.find((edit) => edit.id === currentId);

/** Immich fork: edits saved to sidecars (ADR 0002), cached in the database, rendered by immich-render. */
@Injectable()
export class FotufilmService extends BaseService {
  async getEdits(auth: AuthDto, id: string): Promise<FotufilmEditsResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetEditGet, ids: [id] });
    return this.cached(id);
  }

  /**
  Saves an edit and makes it current. An edit with an id the original already has replaces that
  edit (a second save in one editor session); any other id adds an edit.
  */
  async saveEdit(auth: AuthDto, id: string, { edit }: FotufilmEditSaveDto): Promise<FotufilmEditsResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetEditCreate, ids: [id] });
    const asset = await this.assetRepository.getById(id);
    if (!asset) {
      throw new BadRequestException('Asset not found');
    }
    if (asset.type !== AssetType.Image) {
      throw new BadRequestException('Only images can be edited');
    }
    if (edit.formatVersion !== FORMAT_VERSION) {
      throw new BadRequestException(`Edits are saved in format version ${FORMAT_VERSION}`);
    }

    const sidecarPath = sidecarPathFor(asset.originalPath);
    const host = await this.readText(sidecarPath);
    const read = host === undefined ? ({ kind: 'none' } as const) : readSidecar(host);
    // An unreadable sidecar keeps the cached edits: this save writes them back with the new one.
    const cached = await this.fotufilmEditRepository.getEdits(id);
    const existing = read.kind === 'edits' ? read.edits : cached.edits;
    const edits = existing.some((saved) => saved.id === edit.id)
      ? existing.map((saved) => (saved.id === edit.id ? edit : saved))
      : [...existing, edit];

    let text: string;
    try {
      const stem = stemSidecarFor(asset.originalPath);
      const seed = host === undefined && stem && stem !== sidecarPath ? await this.readText(stem) : undefined;
      text = writeSidecar(host, { edits, currentId: edit.id }, { seed });
    } catch (error) {
      if (error instanceof SidecarWriteError) {
        // Never destroy what we cannot parse: the cached edit stays, and the photo is flagged.
        const reason = `The sidecar ${sidecarPath} is not well-formed XML, so it was not written: ${error.message}`;
        await this.fotufilmEditRepository.setState(id, {
          unreadableReason: reason,
          sidecarModifiedAt: await this.modifiedAt(sidecarPath),
        });
        throw new FotufilmSidecarUnreadableException(reason, sidecarPath);
      }
      throw error;
    }
    assertSidecarTarget(sidecarPath, asset.originalPath);
    await this.storageRepository.createOrOverwriteFile(sidecarPath, Buffer.from(text, 'utf8'));

    await this.fotufilmEditRepository.replaceAll(id, { edits, currentId: edit.id });
    await this.fotufilmEditRepository.setState(id, {
      unreadableReason: null,
      sidecarModifiedAt: await this.modifiedAt(sidecarPath),
    });
    await this.assetRepository.update({ id, isEdited: true });
    // A failure was for the edit this save replaces. Cleared before queueing, so the render's own
    // failure is never overwritten.
    await this.fotufilmEditRepository.setRenderFailure(id, null);
    await this.jobRepository.queue({ name: JobName.AssetEditThumbnailGeneration, data: { id } });

    // Ask Immich to re-read the sidecar: it now holds this original's metadata too.
    await this.assetRepository.upsertFile({ assetId: id, type: AssetFileType.Sidecar, path: sidecarPath });
    await this.jobRepository.queue({ name: JobName.SidecarCheck, data: { id } });

    return this.cached(id);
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

    if (isDeepStrictEqual(currentOf(cached), currentOf(fresh))) {
      return;
    }
    if (fresh.currentId !== null) {
      await this.assetRepository.update({ id: assetId, isEdited: true });
    } else if (cached.currentId !== null) {
      await this.assetRepository.update({ id: assetId, isEdited: false });
    }
    await this.jobRepository.queue({ name: JobName.AssetEditThumbnailGeneration, data: { id: assetId } });
  }

  private async cached(id: string): Promise<FotufilmEditsResponseDto> {
    const { edits, currentId } = await this.fotufilmEditRepository.getEdits(id);
    const state = await this.fotufilmEditRepository.getState(id);
    return {
      edits,
      currentId,
      unreadableReason: state?.unreadableReason ?? null,
      renderFailure: state?.renderFailure ?? null,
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
