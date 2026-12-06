import {
  FORMAT_VERSION,
  PROCESS_VERSION,
  STOCKS,
  applyPreset,
  automaticLens,
  editName,
  importLightroom,
  lightroomEdit,
  newEdit,
  syncMerge,
  withLensChoice,
  type Edit,
  type SyncLeaf,
  type SyncPhoto,
} from '@immich/edit-model';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { OnEvent, OnJob } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import {
  FotufilmSyncStatus,
  FotufilmSyncTargetState,
  type FotufilmSyncCreateDto,
  type FotufilmSyncPreviewDto,
  type FotufilmSyncPreviewResponseDto,
  type FotufilmSyncResponseDto,
} from 'src/dtos/fotufilm-sync.dto.js';
import { ImmichWorker, JobName, JobStatus, Permission, QueueName } from 'src/enum.js';
import type { ArgsOf } from 'src/repositories/event.repository.js';
import { RenderError, type OriginalInfo } from 'src/repositories/fotufilm-render.repository.js';
import type { FotufilmSync, FotufilmSyncTarget } from 'src/repositories/fotufilm-sync.repository.js';
import type { SyncSnapshot } from 'src/schema/tables/fotufilm-sync-target.table.js';
import { BaseService } from 'src/services/base.service.js';
import { findLightroomSources, lightroomContext } from 'src/services/fotufilm-lightroom.js';
import { FotufilmService } from 'src/services/fotufilm.service.js';
import type { JobOf } from 'src/types.js';

/** How long an ended sync is still listed. */
export const RECENT_SYNC_MS = 24 * 60 * 60 * 1000;

/**
How long an ended sync is kept, with its source edit and each target's snapshot: undo works until
then. Older ones go when the worker starts and whenever a sync is started.
*/
export const SYNC_RETENTION_MS = 30 * RECENT_SYNC_MS;

/** How often a target is merged again because its edits changed between the merge and the save. */
const MERGE_ATTEMPTS = 3;

/** Why undo left a target as it is. */
export const EDITED_SINCE_SYNC = 'Edited since the sync, so undo left it as it is';

const SAVED = new Set([FotufilmSyncTargetState.Rendering, FotufilmSyncTargetState.Done]);
const PENDING = new Set([FotufilmSyncTargetState.Queued, FotufilmSyncTargetState.Rendering]);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
Immich fork: sync jobs. Each target in turn gets the source's ticked parts merged into its own edit, is
saved as a sync save and rendered by the edited-thumbnail job, which `saveSynced` queues; the next target
starts once that render has run. Progress lives in the database, so the job carries on without the
editor and after a restart.
*/
@Injectable()
export class FotufilmSyncService extends BaseService {
  private editor?: FotufilmService;

  /** The one writer of sidecars, on this service's repositories. */
  private get edits() {
    this.editor ??= BaseService.create(FotufilmService, this);
    return this.editor;
  }

  async start(auth: AuthDto, dto: FotufilmSyncCreateDto): Promise<FotufilmSyncResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetEditCreate, ids: [dto.sourceId] });
    const source = dto.edit as Edit;
    if (source.formatVersion !== FORMAT_VERSION || source.processVersion > PROCESS_VERSION) {
      throw new BadRequestException(
        `Sync takes edits in format version ${FORMAT_VERSION}, process version ${PROCESS_VERSION} or older`,
      );
    }

    const ids = [...new Set(dto.assetIds)].filter((id) => id !== dto.sourceId);
    const found = await this.fotufilmSyncRepository.getCandidates(ids);
    const candidates = new Map(found.map((asset) => [asset.id, asset]));
    const writable = (id: string) => {
      const asset = candidates.get(id);
      return asset !== undefined && asset.ownerId === auth.user.id && asset.isImage && !asset.isTrashed;
    };
    // One sync at a time over a photo: two at once would each snapshot and undo around the other.
    const busy = await this.fotufilmSyncRepository.getBusyTargets(
      auth.user.id,
      ids.filter((id) => writable(id)),
    );
    if (busy.length > 0) {
      throw new ConflictException(
        `Another sync is still working on ${busy.length} of these photos: wait for it, or stop it first`,
      );
    }
    const targets = ids
      .filter((id) => candidates.has(id))
      .map((assetId, position) => ({
        assetId,
        position,
        state: writable(assetId) ? FotufilmSyncTargetState.Queued : FotufilmSyncTargetState.Skipped,
        editId: randomUUID(),
      }));

    const sync = await this.fotufilmSyncRepository.create(
      {
        ownerId: auth.user.id,
        sourceId: dto.sourceId,
        parts: [...new Set(dto.parts)] as SyncLeaf[],
        sourceEdit: source,
        status: FotufilmSyncStatus.Running,
      },
      targets,
    );
    await this.jobRepository.queue({ name: JobName.FotufilmSyncStep, data: { id: sync.id } });
    await this.forgetOld();
    return this.announce(sync.id);
  }

  /**
  What a sync over these originals would start from that the editor's own list cannot say: how many of
  those it could write to have no edit of ours and a Lightroom edit, which becomes their base and so
  a saved edit. Others' originals count for nothing, as a sync skips them.
  */
  async preview(auth: AuthDto, dto: FotufilmSyncPreviewDto): Promise<FotufilmSyncPreviewResponseDto> {
    const ids = [...new Set(dto.assetIds)];
    const candidates = await this.fotufilmSyncRepository.getCandidates(ids);
    const writable = candidates.filter((asset) => asset.ownerId === auth.user.id && asset.isImage && !asset.isTrashed);
    let lightroomOnly = 0;
    for (const { id } of writable) {
      const existing = await this.edits.readEdits(id);
      if (existing.currentId !== null) {
        continue;
      }
      const asset = await this.assetRepository.getById(id);
      const sources = asset
        ? await findLightroomSources(
            { storage: this.storageRepository, metadata: this.metadataRepository, logger: this.logger },
            asset.originalPath,
          )
        : [];
      lightroomOnly += sources.length > 0 ? 1 : 0;
    }
    return { lightroomOnly };
  }

  async getRecent(auth: AuthDto): Promise<FotufilmSyncResponseDto[]> {
    const syncs = await this.fotufilmSyncRepository.getRecent(auth.user.id, new Date(Date.now() - RECENT_SYNC_MS));
    const targets = await this.fotufilmSyncRepository.getTargetsOf(syncs.map((sync) => sync.id));
    return syncs.map((sync) =>
      this.toDto(
        sync,
        targets.filter((target) => target.syncId === sync.id),
      ),
    );
  }

  async get(auth: AuthDto, id: string): Promise<FotufilmSyncResponseDto> {
    const sync = await this.owned(auth, id);
    return this.toDto(sync, await this.fotufilmSyncRepository.getTargets(id));
  }

  /** Stops the sync: queued targets are skipped, the one being synced finishes, and those synced keep it. */
  async cancel(auth: AuthDto, id: string): Promise<FotufilmSyncResponseDto> {
    const sync = await this.owned(auth, id);
    if (sync.status !== FotufilmSyncStatus.Running) {
      return this.get(auth, id);
    }
    await this.fotufilmSyncRepository.update(id, { status: FotufilmSyncStatus.Cancelled });
    await this.fotufilmSyncRepository.skipQueued(id);
    await this.endIfIdle(id);
    return this.announce(id);
  }

  /** Starts undoing the sync on every target, as one job. A running sync stops first. */
  async undo(auth: AuthDto, id: string): Promise<FotufilmSyncResponseDto> {
    const sync = await this.owned(auth, id);
    if (sync.status === FotufilmSyncStatus.Undoing || sync.status === FotufilmSyncStatus.Undone) {
      return this.get(auth, id);
    }
    await this.fotufilmSyncRepository.update(id, { status: FotufilmSyncStatus.Undoing, endedAt: null });
    await this.fotufilmSyncRepository.skipQueued(id);
    await this.jobRepository.queue({ name: JobName.FotufilmSyncUndo, data: { id } });
    return this.announce(id);
  }

  /** Syncs the next queued target, unless one is still rendering; ends the sync when none is left. */
  @OnJob({ name: JobName.FotufilmSyncStep, queue: QueueName.Editor })
  async handleStep({ id }: JobOf<JobName.FotufilmSyncStep>): Promise<JobStatus> {
    const sync = await this.fotufilmSyncRepository.get(id);
    if (!sync) {
      return JobStatus.Skipped;
    }
    const target = await this.fotufilmSyncRepository.claimNext(id);
    if (!target) {
      await this.endIfIdle(id);
      return JobStatus.Success;
    }
    await this.announce(id);

    try {
      await this.syncTarget(sync, target);
    } catch (error) {
      this.logger.warn(`Sync ${id} could not sync asset ${target.assetId}: ${messageOf(error)}`);
      await this.fotufilmSyncRepository.updateTarget(id, target.assetId, {
        state: FotufilmSyncTargetState.Failed,
        error: messageOf(error),
      });
      await this.announce(id);
      await this.jobRepository.queue({ name: JobName.FotufilmSyncStep, data: { id } });
      return JobStatus.Success;
    }

    // An undo that started while this target was being saved has passed it by.
    const now = await this.fotufilmSyncRepository.get(id);
    if (now && (now.status === FotufilmSyncStatus.Undoing || now.status === FotufilmSyncStatus.Undone)) {
      // The snapshot is the save's, taken after this target was claimed.
      await this.undoTarget({ ...target, before: await this.snapshotOf(id, target.assetId) });
      await this.announce(id);
    }
    return JobStatus.Success;
  }

  /** A target's render has run: it is done, and the sync moves on. */
  @OnEvent({ name: 'JobComplete', workers: [ImmichWorker.Microservices] })
  async onJobComplete(...[, job]: ArgsOf<'JobComplete'>) {
    if (job.name !== JobName.AssetEditThumbnailGeneration) {
      return;
    }
    for (const target of await this.fotufilmSyncRepository.getRenderingFor(job.data.id)) {
      await this.fotufilmSyncRepository.updateTarget(
        target.syncId,
        target.assetId,
        { state: FotufilmSyncTargetState.Done },
        { onlyIn: [FotufilmSyncTargetState.Rendering] },
      );
      await this.announce(target.syncId);
      await this.jobRepository.queue({ name: JobName.FotufilmSyncStep, data: { id: target.syncId } });
    }
  }

  /** Every target the sync saved goes back to how it was before, unless it was edited since. */
  @OnJob({ name: JobName.FotufilmSyncUndo, queue: QueueName.Editor })
  async handleUndo({ id }: JobOf<JobName.FotufilmSyncUndo>): Promise<JobStatus> {
    const sync = await this.fotufilmSyncRepository.get(id);
    if (!sync || sync.status !== FotufilmSyncStatus.Undoing) {
      return JobStatus.Skipped;
    }
    for (const target of await this.fotufilmSyncRepository.getTargets(id)) {
      if (target.state !== FotufilmSyncTargetState.Undone && target.before) {
        await this.undoTarget(target);
      }
    }
    await this.fotufilmSyncRepository.settleRendering(id);
    await this.fotufilmSyncRepository.update(id, { status: FotufilmSyncStatus.Undone, endedAt: new Date() });
    await this.announce(id);
    return JobStatus.Success;
  }

  @OnEvent({ name: 'AppBootstrap', workers: [ImmichWorker.Microservices] })
  async onBootstrap() {
    await this.forgetOld();
    await this.resume();
  }

  private forgetOld() {
    return this.fotufilmSyncRepository.deleteEndedBefore(new Date(Date.now() - SYNC_RETENTION_MS));
  }

  /**
  Picks up syncs a restart interrupted. A target saved before it waits for its render again; one claimed
  but not saved goes back to the queue, keeping the snapshot it may already have.
  */
  async resume(): Promise<void> {
    for (const sync of await this.fotufilmSyncRepository.getUnfinished()) {
      if (sync.status === FotufilmSyncStatus.Undoing) {
        await this.jobRepository.queue({ name: JobName.FotufilmSyncUndo, data: { id: sync.id } });
        continue;
      }
      for (const target of await this.fotufilmSyncRepository.getTargets(sync.id)) {
        if (target.state !== FotufilmSyncTargetState.Rendering) {
          continue;
        }
        if (await this.isSaved(target)) {
          await this.jobRepository.queue({ name: JobName.AssetEditThumbnailGeneration, data: { id: target.assetId } });
        } else {
          await this.fotufilmSyncRepository.updateTarget(sync.id, target.assetId, {
            state: FotufilmSyncTargetState.Queued,
          });
        }
      }
      await this.jobRepository.queue({ name: JobName.FotufilmSyncStep, data: { id: sync.id } });
    }
  }

  /**
  Saves the sync to one target: the merge of the source's ticked parts into its own edit, with its
  snapshot taken in the same locked step as the write (`saveSynced`). Edits saved to the target
  between the merge and the write are merged over again, not built on blind. A target that already
  holds the sync's edit (a retry) is not saved again.
  */
  private async syncTarget(sync: FotufilmSync, target: FotufilmSyncTarget) {
    const asset = await this.assetRepository.getById(target.assetId);
    if (!asset) {
      throw new NotFoundException(`Asset ${target.assetId} not found`);
    }
    const photos = await this.photosFor(sync, asset.originalPath);
    const render = () =>
      this.jobRepository.queue({ name: JobName.AssetEditThumbnailGeneration, data: { id: target.assetId } });
    for (let attempt = 0; attempt < MERGE_ATTEMPTS; attempt++) {
      const existing = await this.edits.readEdits(target.assetId);
      if (existing.edits.some((edit) => edit.id === target.editId)) {
        return render();
      }
      const base = await this.baseFor(sync.ownerId, asset, existing);
      const merged = syncMerge(sync.sourceEdit, base, sync.parts, { id: target.editId, photos });
      const { film } = merged.parts;
      const filmName = film.enabled && film.stock ? (STOCKS[film.stock]?.name ?? film.stock) : undefined;
      const { outcome, createdSidecar } = await this.edits.saveSynced(
        target.assetId,
        { ...merged, name: editName({ film: filmName, date: new Date() }) },
        existing,
        (before) => this.fotufilmSyncRepository.setSnapshot(sync.id, target.assetId, before),
      );
      if (outcome === 'already') {
        return render();
      }
      if (outcome === 'saved') {
        if (createdSidecar) {
          await this.fotufilmSyncRepository.setSnapshot(sync.id, target.assetId, { ...existing, createdSidecar });
        }
        return;
      }
    }
    throw new Error('Its edits kept changing while the sync tried to save to it');
  }

  /**
  The edit a target's own parts come from: its current edit; else its first Lightroom edit, imported as
  the rendered-copy job imports it; else its owner's default preset on a new edit; else a new edit.
  */
  private async baseFor(
    ownerId: string,
    asset: { id: string; originalPath: string },
    existing: SyncSnapshot,
  ): Promise<Edit> {
    const current = existing.edits.find((edit) => edit.id === existing.currentId);
    if (current) {
      return current;
    }
    const [source] = await findLightroomSources(
      { storage: this.storageRepository, metadata: this.metadataRepository, logger: this.logger },
      asset.originalPath,
      { strict: true },
    );
    if (source) {
      const imported = importLightroom(
        source.settings,
        await lightroomContext(this.fotufilmRenderRepository, asset.originalPath),
      );
      return lightroomEdit(imported, { id: asset.id, name: '', processVersion: PROCESS_VERSION });
    }

    // As the editor opens an original with no edit: the lens chosen for it, then the default preset.
    const original = await this.originalOf(asset.originalPath);
    const blank = newEdit({ id: asset.id, name: '' });
    if (original) {
      blank.parts.lens = withLensChoice(blank.parts.lens, automaticLens(original.lens));
    }
    const presets = await this.fotufilmPresetRepository.getAll(ownerId);
    const preset = presets.find((item) => item.isDefault);
    return preset
      ? applyPreset(blank, preset.parts, {
          cameraProfiles: original?.cameraProfiles ?? null,
          lens: original?.lens ?? null,
        })
      : blank;
  }

  /** What immich-render says of an original; null when it cannot say. */
  private async originalOf(originalPath: string): Promise<OriginalInfo | null> {
    try {
      return await this.fotufilmRenderRepository.original(originalPath);
    } catch (error) {
      if (error instanceof RenderError) {
        return null;
      }
      throw error;
    }
  }

  /**
  The source and the target as immich-render sees them, when a ticked part is chosen or placed by
  the photograph: the lens, the masks. Without them such a part is not synced at all, so the target
  fails rather than take another photograph's lens choice or masks out of place.
  */
  private async photosFor(sync: FotufilmSync, targetPath: string) {
    if (sync.parts.every((leaf) => leaf !== 'lens' && leaf !== 'masks')) {
      return;
    }
    const source = await this.assetRepository.getById(sync.sourceId);
    if (!source) {
      throw new NotFoundException(`The sync's source ${sync.sourceId} is gone`);
    }
    const photo = async (originalPath: string): Promise<SyncPhoto> => {
      const { lens, width, height } = await this.fotufilmRenderRepository.original(originalPath);
      return { lens, size: { width, height } };
    };
    return { source: await photo(source.originalPath), target: await photo(targetPath) };
  }

  private async undoTarget(target: FotufilmSyncTarget & { before: SyncSnapshot | null }) {
    if (!target.before) {
      return;
    }
    try {
      const result = await this.edits.unsync(target.assetId, target.editId, target.before);
      if (result === 'restored') {
        await this.fotufilmSyncRepository.updateTarget(target.syncId, target.assetId, {
          state: FotufilmSyncTargetState.Undone,
          error: null,
        });
      } else if (result === 'edited-since') {
        await this.fotufilmSyncRepository.updateTarget(target.syncId, target.assetId, { error: EDITED_SINCE_SYNC });
      }
    } catch (error) {
      this.logger.warn(`Sync ${target.syncId} could not be undone on asset ${target.assetId}: ${messageOf(error)}`);
      await this.fotufilmSyncRepository.updateTarget(target.syncId, target.assetId, { error: messageOf(error) });
    }
  }

  private async snapshotOf(syncId: string, assetId: string) {
    const targets = await this.fotufilmSyncRepository.getTargets(syncId);
    return targets.find((target) => target.assetId === assetId)?.before ?? null;
  }

  private async isSaved(target: FotufilmSyncTarget) {
    const { edits } = await this.edits.readEdits(target.assetId);
    return edits.some((edit) => edit.id === target.editId);
  }

  /** Ends a running or cancelled sync once no target is queued or rendering. */
  private async endIfIdle(id: string) {
    const sync = await this.fotufilmSyncRepository.get(id);
    if (!sync || sync.endedAt || ![FotufilmSyncStatus.Running, FotufilmSyncStatus.Cancelled].includes(sync.status)) {
      return;
    }
    const targets = await this.fotufilmSyncRepository.getTargets(id);
    if (targets.some((target) => PENDING.has(target.state))) {
      return;
    }
    await this.fotufilmSyncRepository.update(id, {
      status: sync.status === FotufilmSyncStatus.Running ? FotufilmSyncStatus.Finished : sync.status,
      endedAt: new Date(),
    });
    await this.announce(id);
  }

  private async owned(auth: AuthDto, id: string): Promise<FotufilmSync> {
    const sync = await this.fotufilmSyncRepository.get(id);
    if (!sync || sync.ownerId !== auth.user.id) {
      throw new NotFoundException('Sync not found');
    }
    return sync;
  }

  /** Sends the sync as it is now to its owner, and returns it. */
  private async announce(id: string): Promise<FotufilmSyncResponseDto> {
    const sync = await this.fotufilmSyncRepository.get(id);
    if (!sync) {
      throw new NotFoundException('Sync not found');
    }
    const dto = this.toDto(sync, await this.fotufilmSyncRepository.getTargets(id));
    this.websocketRepository.clientSend('on_fotufilm_sync', sync.ownerId, dto);
    return dto;
  }

  private toDto(sync: FotufilmSync, targets: FotufilmSyncTarget[]): FotufilmSyncResponseDto {
    return {
      id: sync.id,
      sourceId: sync.sourceId,
      status: sync.status,
      parts: sync.parts,
      total: targets.length,
      done: targets.filter((target) => SAVED.has(target.state)).length,
      targets: targets.map(({ assetId, state }) => ({ assetId, state })),
      createdAt: new Date(sync.createdAt).toISOString(),
    };
  }
}
