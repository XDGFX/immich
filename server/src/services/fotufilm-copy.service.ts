import { PROCESS_VERSION, importLightroom, isUnedited, lightroomEdit, type Edit } from '@immich/edit-model';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import sharp from 'sharp';
import { OnEvent, OnJob } from 'src/decorators.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { FotufilmEditorPresenceDto, FotufilmRenderedCopiesDto } from 'src/dtos/fotufilm.dto.js';
import { AssetType, ImmichWorker, JobName, JobStatus, Permission, QueueName } from 'src/enum.js';
import { RenderError } from 'src/repositories/fotufilm-render.repository.js';
import type {
  LensFallbackRecord,
  ProfileFallbackRecord,
  RenderFailure,
} from 'src/schema/tables/fotufilm-original.table.js';
import { BaseService } from 'src/services/base.service.js';
import {
  CopyFailureCode,
  RENDERED_COPY_ATTEMPTS,
  RENDERED_COPY_CREATOR_TOOL,
  RENDERED_COPY_QUALITY,
  SETTLE_CHECK_CRON,
  assertWriteTarget,
  isOurRenderedCopy,
  removeRenderedCopy,
  renderedCopyPathFor,
  renderedCopyTemporaryPathFor,
  settleCutoffs,
  staleTemporariesOf,
} from 'src/services/fotufilm-files.js';
import { LightroomSourceError, findLightroomSources } from 'src/services/fotufilm-lightroom.js';
import type { JobOf } from 'src/types.js';
import { mimeTypes } from 'src/utils/mime-types.js';
import { handlePromiseError } from 'src/utils/misc.js';

const SETTLE_CRON_NAME = 'FotufilmRenderedCopies';

type CopyAsset = {
  id: string;
  originalPath: string;
  exifInfo?: { rating: number | null; orientation?: string | null } | null;
};

/**
Immich fork: rendered copies (GLOSSARY.md). The current edit is written as `<original>.edit.jpg` beside
its original once it settles, or for every original in a folder or date range when someone starts the
job. Lightroom edits get one only through that job, until they are saved.
*/
@Injectable()
export class FotufilmCopyService extends BaseService {
  @OnEvent({ name: 'ConfigInit', workers: [ImmichWorker.Microservices] })
  onConfigInit() {
    this.cronRepository.create({
      name: SETTLE_CRON_NAME,
      expression: SETTLE_CHECK_CRON,
      onTick: () => handlePromiseError(this.queueSettledCopies(), this.logger),
    });
  }

  /** An open editor's heartbeat: the original, and every other the session has had open, stay present. */
  async markEditorPresent(auth: AuthDto, id: string, { session }: FotufilmEditorPresenceDto): Promise<void> {
    await this.requireAccess({ auth, permission: Permission.AssetEditGet, ids: [id] });
    await this.fotufilmEditRepository.markEditorPresent(id, session, new Date());
  }

  /** Queues a rendered copy for every save that has settled by `now`. */
  async queueSettledCopies(now = new Date()): Promise<void> {
    const ids = await this.fotufilmEditRepository.getSettled(settleCutoffs(now));
    await this.jobRepository.queueAll(
      ids.map((id) => ({ name: JobName.FotufilmRenderedCopyWrite, data: { id, reason: 'settled' } }) as const),
    );
  }

  /** Starts writing rendered copies of a user's originals in a folder or date range, Lightroom edits included. */
  async startRenderedCopies(auth: AuthDto, { folder, takenAfter, takenBefore }: FotufilmRenderedCopiesDto) {
    await this.jobRepository.queue({
      name: JobName.FotufilmRenderedCopyQueueAll,
      data: {
        userId: auth.user.id,
        folder,
        takenAfter: takenAfter?.toISOString(),
        takenBefore: takenBefore?.toISOString(),
      },
    });
  }

  @OnJob({ name: JobName.FotufilmRenderedCopyQueueAll, queue: QueueName.Editor })
  async handleQueueAll({
    userId,
    folder,
    takenAfter,
    takenBefore,
  }: JobOf<JobName.FotufilmRenderedCopyQueueAll>): Promise<JobStatus> {
    const ids = await this.fotufilmEditRepository.getForRenderedCopies({
      userId,
      folder,
      takenAfter: takenAfter ? new Date(takenAfter) : undefined,
      takenBefore: takenBefore ? new Date(takenBefore) : undefined,
    });
    await this.jobRepository.queueAll(
      ids.map((id) => ({ name: JobName.FotufilmRenderedCopyWrite, data: { id, reason: 'job' } }) as const),
    );
    return JobStatus.Success;
  }

  /**
  Writes an original's rendered copy, or deletes it when there is no edit to render. A file of the copy's
  name the fork did not write is never replaced or deleted. A copy that fails for good is recorded and not
  tried again until the next save; one immich-render could not be reached for stays due for
  `RENDERED_COPY_ATTEMPTS` tries. A copy whose edit is no longer current when it is ready is dropped.
  */
  @OnJob({ name: JobName.FotufilmRenderedCopyWrite, queue: QueueName.Editor })
  async handleWrite({ id, reason }: JobOf<JobName.FotufilmRenderedCopyWrite>): Promise<JobStatus> {
    const asset = await this.assetRepository.getById(id, { exifInfo: true });
    if (!asset || asset.type !== AssetType.Image) {
      return JobStatus.Skipped;
    }
    // Taken first, so a save made while this one renders keeps its own copy due.
    const state = await this.fotufilmEditRepository.getState(id);
    const savedAt = state?.lastSavedAt ?? null;
    const current = await this.fotufilmEditRepository.getCurrent(id);
    const copyPath = renderedCopyPathFor(asset.originalPath);
    const notOurs = {
      code: CopyFailureCode.NotOurs,
      message: `${copyPath} was not written by Immich, so it is left as it is`,
    };

    try {
      const edit = await this.editToRender(asset, current, reason);
      if (!edit) {
        const removed = await removeRenderedCopy(
          { storage: this.storageRepository, metadata: this.metadataRepository },
          asset.originalPath,
        );
        await this.recordCopy(id, reason, savedAt, removed === 'not-ours' ? notOurs : null);
        return removed === 'not-ours' ? JobStatus.Skipped : JobStatus.Success;
      }
      if (
        (await this.storageRepository.checkFileExists(copyPath)) &&
        !(await isOurRenderedCopy(this.metadataRepository, copyPath))
      ) {
        await this.recordCopy(id, reason, savedAt, notOurs);
        return JobStatus.Skipped;
      }

      const { image, profileFallback, lensFallback } = await this.fotufilmRenderRepository.render({
        originalPath: asset.originalPath,
        edit,
      });
      const stillCurrent = async () => {
        const now = await this.fotufilmEditRepository.getState(id);
        return (
          (now?.lastSavedAt?.getTime() ?? null) === (savedAt?.getTime() ?? null) &&
          isDeepStrictEqual(await this.fotufilmEditRepository.getCurrent(id), current)
        );
      };
      if (!(await this.writeCopy(asset, image, stillCurrent))) {
        this.logger.log(`Dropped the rendered copy of ${asset.originalPath}: its edit changed while it rendered`);
        return JobStatus.Skipped;
      }
      await this.recordCopy(id, reason, savedAt, null, { profileFallback, lensFallback: lensFallback ?? null });
      return JobStatus.Success;
    } catch (error) {
      return this.failed(asset, reason, savedAt, error);
    }
  }

  /** What a write job leaves on record. A hand-started job's failure leaves any save's copy still due. */
  private async recordCopy(
    id: string,
    reason: 'settled' | 'job',
    savedAt: Date | null,
    failure: RenderFailure | null,
    fallbacks: { profileFallback?: ProfileFallbackRecord | null; lensFallback?: LensFallbackRecord | null } = {},
  ) {
    if (failure && reason === 'job') {
      await this.fotufilmEditRepository.setCopyFailure(id, failure);
      return;
    }
    await this.fotufilmEditRepository.markCopy(id, savedAt, failure, fallbacks);
  }

  private async failed(
    asset: CopyAsset,
    reason: 'settled' | 'job',
    savedAt: Date | null,
    error: unknown,
  ): Promise<JobStatus> {
    this.logger.warn(`No rendered copy of ${asset.originalPath}: ${error}`);
    if (error instanceof RenderError && error.retryable && reason === 'settled') {
      const attempts = await this.fotufilmEditRepository.countCopyAttempt(asset.id);
      if (attempts < RENDERED_COPY_ATTEMPTS) {
        return JobStatus.Failed;
      }
    }
    let failure: RenderFailure;
    if (error instanceof RenderError) {
      failure = { code: error.code, message: error.detail };
    } else if (error instanceof LightroomSourceError) {
      failure = { code: CopyFailureCode.LightroomUnreadable, message: error.message };
    } else {
      failure = { code: CopyFailureCode.WriteFailed, message: String(error) };
    }
    await this.recordCopy(asset.id, reason, savedAt, failure);
    return JobStatus.Failed;
  }

  /**
  The current edit, unless it is Camera original. With no edit of ours, the hand-started job renders the
  first Lightroom edit as the editor would open it; settling never does. A Lightroom edit that cannot be
  read throws rather than counting as none.
  */
  private async editToRender(
    asset: CopyAsset,
    current: Edit | undefined,
    reason: 'settled' | 'job',
  ): Promise<Edit | undefined> {
    if (current) {
      return isUnedited(current) ? undefined : current;
    }
    if (reason !== 'job') {
      return;
    }
    const [source] = await findLightroomSources(
      { storage: this.storageRepository, metadata: this.metadataRepository, logger: this.logger },
      asset.originalPath,
      { strict: true },
    );
    if (!source) {
      return;
    }
    // Imported with what the editor imports with (Darkroom.svelte), or the copy would not be the edit
    // the editor opens: the as-shot white, the original's lens, and its shape and orientation for masks.
    const { asShotWhite, lens, width, height } = await this.fotufilmRenderRepository.original(asset.originalPath);
    const imported = importLightroom(source.settings, {
      raw: mimeTypes.isRaw(asset.originalPath),
      asShotWhite,
      lens,
      photo: { width, height },
      orientation: Number(asset.exifInfo?.orientation) || 1,
    });
    // The original's id keeps its grain the same each time the job renders it.
    const edit = lightroomEdit(imported, { id: asset.id, name: '', processVersion: PROCESS_VERSION });
    return isUnedited(edit) ? undefined : edit;
  }

  /**
  The JPEG is written under a temporary name no app reads, given the original's metadata, and renamed over
  the copy only if `stillCurrent()` says its edit is still the one to show; otherwise it is dropped. Any
  temporary an earlier write left behind goes too. Returns whether the copy was written.
  */
  private async writeCopy(asset: CopyAsset, png: Buffer, stillCurrent: () => Promise<boolean>): Promise<boolean> {
    const { data, info } = await sharp(png)
      .withIccProfile('p3')
      .jpeg({ quality: RENDERED_COPY_QUALITY, chromaSubsampling: '4:4:4' })
      .toBuffer({ resolveWithObject: true });

    const target = renderedCopyPathFor(asset.originalPath);
    const temporary = renderedCopyTemporaryPathFor(asset.originalPath, randomUUID());
    assertWriteTarget(target, asset.originalPath);
    assertWriteTarget(temporary, asset.originalPath);
    try {
      await this.storageRepository.createOrOverwriteFile(temporary, data);
      await this.metadataRepository.writeRenderedCopyTags(asset.originalPath, temporary, {
        width: info.width,
        height: info.height,
        creatorTool: RENDERED_COPY_CREATOR_TOOL,
        rating: asset.exifInfo?.rating ?? null,
      });
      if (!(await stillCurrent())) {
        await this.storageRepository.unlink(temporary);
        return false;
      }
      await this.storageRepository.rename(temporary, target);
    } catch (error) {
      await this.storageRepository.unlink(temporary).catch(() => {});
      throw error;
    }
    for (const stale of await staleTemporariesOf(this.storageRepository, asset.originalPath)) {
      assertWriteTarget(stale, asset.originalPath);
      await this.storageRepository.unlink(stale).catch(() => {});
    }
    return true;
  }
}
