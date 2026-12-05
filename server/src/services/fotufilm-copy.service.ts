import {
  PROCESS_VERSION,
  importLightroom,
  isUnedited,
  lightroomEdit,
  needsAsShotWhite,
  type Edit,
} from '@immich/edit-model';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { OnEvent, OnJob } from 'src/decorators.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { FotufilmEditorPresenceDto, FotufilmRenderedCopiesDto } from 'src/dtos/fotufilm.dto.js';
import { AssetType, ImmichWorker, JobName, JobStatus, Permission, QueueName } from 'src/enum.js';
import { RenderError, type OriginalInfo } from 'src/repositories/fotufilm-render.repository.js';
import { BaseService } from 'src/services/base.service.js';
import {
  RENDERED_COPY_CREATOR_TOOL,
  RENDERED_COPY_QUALITY,
  SETTLE_CHECK_CRON,
  assertWriteTarget,
  removeRenderedCopy,
  renderedCopyPathFor,
  renderedCopyTemporaryPathFor,
  settleCutoffs,
} from 'src/services/fotufilm-files.js';
import { findLightroomSources } from 'src/services/fotufilm-lightroom.js';
import type { JobOf } from 'src/types.js';
import { mimeTypes } from 'src/utils/mime-types.js';
import { handlePromiseError } from 'src/utils/misc.js';

const SETTLE_CRON_NAME = 'FotufilmRenderedCopies';

type CopyAsset = { id: string; originalPath: string; exifInfo?: { rating: number | null } | null };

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
  Writes an original's rendered copy, or deletes it when there is no edit to render. A copy immich-render
  refuses for good (an original over its size limit) is recorded and not asked for again until the next
  save; one it could not be reached for stays due.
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

    let image: Buffer;
    try {
      const edit = await this.editToRender(asset, reason);
      if (!edit) {
        await removeRenderedCopy(this.storageRepository, asset.originalPath);
        await this.fotufilmEditRepository.markCopy(id, savedAt, null);
        return JobStatus.Success;
      }
      ({ image } = await this.fotufilmRenderRepository.render({ originalPath: asset.originalPath, edit }));
    } catch (error) {
      if (!(error instanceof RenderError)) {
        throw error;
      }
      this.logger.warn(`No rendered copy of ${asset.originalPath}: ${error.message}`);
      if (!error.retryable) {
        await this.fotufilmEditRepository.markCopy(id, savedAt, { code: error.code, message: error.detail });
      }
      return JobStatus.Failed;
    }

    await this.writeCopy(asset, image);
    await this.fotufilmEditRepository.markCopy(id, savedAt, null);
    return JobStatus.Success;
  }

  /**
  The current edit, unless it is Camera original. With no edit of ours, the hand-started job renders the
  first Lightroom edit as the editor would open it; settling never does.
  */
  private async editToRender(asset: CopyAsset, reason: 'settled' | 'job'): Promise<Edit | undefined> {
    const current = await this.fotufilmEditRepository.getCurrent(asset.id);
    if (current) {
      return isUnedited(current) ? undefined : current;
    }
    if (reason !== 'job') {
      return;
    }
    const [source] = await findLightroomSources(
      { storage: this.storageRepository, metadata: this.metadataRepository, logger: this.logger },
      asset.originalPath,
    );
    if (!source) {
      return;
    }
    const raw = mimeTypes.isRaw(asset.originalPath);
    let asShotWhite: OriginalInfo['asShotWhite'] = null;
    if (needsAsShotWhite(source.settings, { raw })) {
      ({ asShotWhite } = await this.fotufilmRenderRepository.original(asset.originalPath));
    }
    const imported = importLightroom(source.settings, { raw, asShotWhite });
    // The original's id keeps its grain the same each time the job renders it.
    const edit = lightroomEdit(imported, { id: asset.id, name: '', processVersion: PROCESS_VERSION });
    return isUnedited(edit) ? undefined : edit;
  }

  /**
  The JPEG is written under a temporary name that no library imports, given the original's metadata,
  then renamed over the copy: other apps never see half a file.
  */
  private async writeCopy(asset: CopyAsset, png: Buffer) {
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
      await this.storageRepository.rename(temporary, target);
    } catch (error) {
      await this.storageRepository.unlink(temporary).catch(() => {});
      throw error;
    }
  }
}
