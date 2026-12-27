import { BadRequestException, Injectable } from '@nestjs/common';
import { isUndefined, omitBy } from 'lodash-es';
import { DateTime, Duration } from 'luxon';
import { ASSET_VISIBILITY_DEPENDENT_PATHS } from 'src/constants.js';
import { StorageCore } from 'src/cores/storage.core.js';
import type { AssetFile } from 'src/database.js';
import { OnJob } from 'src/decorators.js';
import { AssetResponseDto, SanitizedAssetResponseDto, mapAsset } from 'src/dtos/asset-response.dto.js';
import {
  AssetBulkDeleteDto,
  AssetBulkUpdateDto,
  AssetCopyDto,
  AssetJobName,
  AssetJobsDto,
  AssetMetadataBulkDeleteDto,
  AssetMetadataBulkResponseDto,
  AssetMetadataBulkUpsertDto,
  AssetMetadataResponseDto,
  AssetMetadataUpsertDto,
  AssetStatsDto,
  UpdateAssetDto,
  mapStats,
} from 'src/dtos/asset.dto.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import {
  AssetEditAction,
  AssetEditsCreateDto,
  AssetEditsResponseDto,
  AssetRotateDto,
  AssetRotateResponseDto,
  type AssetEditActionItem,
} from 'src/dtos/editing.dto.js';
import { AssetOcrResponseDto } from 'src/dtos/ocr.dto.js';
import {
  AssetFileType,
  AssetStatus,
  AssetType,
  AssetVisibility,
  ChecksumAlgorithm,
  JobName,
  JobStatus,
  Permission,
  QueueName,
} from 'src/enum.js';
import type { AssetRepository } from 'src/repositories/asset.repository.js';
import { Resource } from 'src/resource-paths.js';
import { BaseService } from 'src/services/base.service.js';
import type { JobItem, JobOf } from 'src/types.js';
import { requireElevatedPermission } from 'src/utils/access.js';
import {
  getAssetFiles,
  getDimensions,
  isPanorama,
  onAfterUnlink,
  onBeforeLink,
  onBeforeUnlink,
} from 'src/utils/asset.util.js';
import { isAssetChecksumConstraint, updateLockedColumns } from 'src/utils/database.js';
import { extractTimeZone } from 'src/utils/date.js';
import { rotateEdits } from 'src/utils/editor.js';
import { batched, findOrFail } from 'src/utils/misc.js';
import { getRotationPatches, getXmpPatches, type FilePatch, type RotationAngle } from 'src/utils/rotate-file.js';
import { transformOcrBoundingBox } from 'src/utils/transform.js';

type EditableAsset = NonNullable<Awaited<ReturnType<AssetRepository['getForEdit']>>>;
type RotatableOriginal = { asset: EditableAsset; patches: FilePatch[] };

@Injectable()
export class AssetService extends BaseService {
  async getStatistics(auth: AuthDto, dto: AssetStatsDto) {
    if (dto.visibility === AssetVisibility.Locked) {
      requireElevatedPermission(auth);
    }

    const stats = await this.assetRepository.getStatistics(auth.user.id, dto);
    return mapStats(stats);
  }

  async get(auth: AuthDto, id: string): Promise<AssetResponseDto | SanitizedAssetResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [id] });

    const asset = await this.assetRepository.getById(id, {
      exifInfo: true,
      owner: true,
      faces: { person: true, viewingUserId: auth.user.id },
      stack: { assets: true },
      edits: true,
      tags: true,
    });

    if (!asset) {
      throw new BadRequestException('Asset not found');
    }

    return mapAsset(asset, { withStack: true, auth });
  }

  async update(auth: AuthDto, id: string, dto: UpdateAssetDto): Promise<AssetResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetUpdate, ids: [id] });

    const { description, dateTimeOriginal, latitude, longitude, rating, ...rest } = dto;
    const repos = { asset: this.assetRepository, event: this.eventRepository };

    let previousMotion: { id: string } | null = null;
    if (rest.livePhotoVideoId) {
      await this.requireAccess({ auth, permission: Permission.AssetUpdate, ids: [rest.livePhotoVideoId] });
      await onBeforeLink(repos, { userId: auth.user.id, livePhotoVideoId: rest.livePhotoVideoId });
    } else if (rest.livePhotoVideoId === null) {
      const asset = await this.findOrFail(id);
      if (asset.livePhotoVideoId) {
        previousMotion = await onBeforeUnlink(repos, { livePhotoVideoId: asset.livePhotoVideoId });
      }
    }

    const wroteMetadata = await this.updateExif({ id, description, dateTimeOriginal, latitude, longitude, rating });

    const asset = await this.assetRepository.update({ id, ...rest });

    if (previousMotion && asset) {
      await onAfterUnlink(repos, {
        userId: auth.user.id,
        livePhotoVideoId: previousMotion.id,
        visibility: asset.visibility,
      });
    }

    if (!asset) {
      throw new BadRequestException('Asset not found');
    }

    if (rest.visibility !== undefined) {
      await this.onVisibilityChange(auth, [id], rest.visibility);
    }

    if (Object.values(dto).some((value) => value !== undefined)) {
      const { isFavorite, visibility, livePhotoVideoId } = rest;
      const changesVisibility = visibility !== undefined || livePhotoVideoId !== undefined;
      this.resourceRepository.send({
        userIds: [auth.user.id],
        changed: [
          Resource.asset({ id }),
          (isFavorite !== undefined || changesVisibility) && Resource.assetStatistics(),
          ...(changesVisibility ? ASSET_VISIBILITY_DEPENDENT_PATHS : []),
          (isFavorite !== undefined || latitude !== undefined || longitude !== undefined) && Resource.mapMarkers(),
        ],
      });
    }

    if (!wroteMetadata) {
      this.websocketRepository.clientSend('on_asset_update', auth.user.id, mapAsset(asset, { auth }));
    }

    return this.get(auth, id) as Promise<AssetResponseDto>;
  }

  async updateAll(auth: AuthDto, dto: AssetBulkUpdateDto): Promise<void> {
    const {
      ids,
      isFavorite,
      visibility,
      dateTimeOriginal,
      latitude,
      longitude,
      rating,
      description,
      duplicateId,
      dateTimeRelative,
      timeZone,
    } = dto;
    await this.requireAccess({ auth, permission: Permission.AssetUpdate, ids });

    const assetDto = omitBy({ isFavorite, visibility, duplicateId }, isUndefined);
    const exifDto = omitBy(
      {
        latitude,
        longitude,
        rating,
        description,
        dateTimeOriginal,
      },
      isUndefined,
    );

    let shouldWriteSidecar = false;
    if (Object.keys(exifDto).length > 0) {
      await this.assetRepository.updateAllExif(ids, exifDto);
      shouldWriteSidecar = true;
    }

    const extractedTimeZone = extractTimeZone(dateTimeOriginal);

    if (
      (dateTimeRelative !== undefined && dateTimeRelative !== 0) ||
      timeZone !== undefined ||
      extractedTimeZone?.type === 'fixed'
    ) {
      await this.assetRepository.updateDateTimeOriginal(ids, dateTimeRelative, timeZone ?? extractedTimeZone?.name);
      shouldWriteSidecar = true;
    }

    if (Object.keys(assetDto).length > 0) {
      await this.assetRepository.updateAll(ids, assetDto);
    }

    const changedIds = visibility === undefined ? ids : await this.onVisibilityChange(auth, ids, visibility);

    if (shouldWriteSidecar || Object.keys(assetDto).length > 0) {
      this.resourceRepository.send({
        userIds: [auth.user.id],
        changed: [
          Resource.assets(),
          ...(visibility === undefined ? [] : ASSET_VISIBILITY_DEPENDENT_PATHS),
          (isFavorite !== undefined || latitude !== undefined || longitude !== undefined) && Resource.mapMarkers(),
          duplicateId !== undefined && Resource.duplicates(),
        ],
      });
    }

    if (shouldWriteSidecar) {
      await this.jobRepository.queueAll(ids.map((id) => ({ name: JobName.SidecarWrite, data: { id } })));
    } else {
      const assets = await this.assetRepository.getByIds(changedIds);
      for (const asset of assets) {
        this.websocketRepository.clientSend('on_asset_update', auth.user.id, mapAsset(asset, { auth }));
      }
    }
  }

  /** Locking takes the whole stack, and removes the assets from everything that shows them elsewhere. */
  private async onVisibilityChange(auth: AuthDto, ids: string[], visibility: AssetVisibility): Promise<string[]> {
    if (visibility !== AssetVisibility.Locked) {
      await this.assetRepository.resyncRelated(ids);
      return ids;
    }

    const lockedIds = await this.assetRepository.getIdsWithStackMembers(ids);
    const selected = new Set(ids);
    await this.assetRepository.updateAll(
      lockedIds.filter((id) => !selected.has(id)),
      { visibility },
    );
    await this.assetRepository.resyncRelated(lockedIds);
    await this.albumRepository.removeAssetsFromAll(lockedIds);
    await this.sharedLinkAssetRepository.removeAssetsFromAll(lockedIds);
    await this.eventRepository.emit('AssetLockAll', { assetIds: lockedIds, userId: auth.user.id });

    return lockedIds;
  }

  async copy(
    auth: AuthDto,
    {
      sourceId,
      targetId,
      albums = true,
      sidecar = true,
      sharedLinks = true,
      stack = true,
      favorite = true,
    }: AssetCopyDto,
  ) {
    await this.requireAccess({ auth, permission: Permission.AssetCopy, ids: [sourceId, targetId] });
    const sourceAsset = await this.assetRepository.getForCopy(sourceId);
    const targetAsset = await this.assetRepository.getForCopy(targetId);

    if (!sourceAsset || !targetAsset) {
      throw new BadRequestException('Both assets must exist');
    }

    if (sourceId === targetId) {
      throw new BadRequestException('Source and target id must be distinct');
    }

    if (albums) {
      await this.albumRepository.copyAlbums({ sourceAssetId: sourceId, targetAssetId: targetId });
    }

    if (sharedLinks) {
      await this.sharedLinkAssetRepository.copySharedLinks({ sourceAssetId: sourceId, targetAssetId: targetId });
    }

    if (stack) {
      await this.copyStack({ sourceAsset, targetAsset });
    }

    if (favorite) {
      await this.assetRepository.update({ id: targetId, isFavorite: sourceAsset.isFavorite });
    }

    if (sidecar) {
      await this.copySidecar({ sourceAsset, targetAsset });
    }

    this.resourceRepository.send({
      userIds: [auth.user.id],
      changed: [
        Resource.asset({ id: targetId }),
        albums && Resource.albums(),
        sharedLinks && Resource.sharedLinks(),
        stack && !!sourceAsset.stackId && Resource.stacks(),
        favorite && Resource.assetStatistics(),
      ],
    });
  }

  private async copyStack({
    sourceAsset,
    targetAsset,
  }: {
    sourceAsset: { id: string; stackId: string | null };
    targetAsset: { id: string; stackId: string | null };
  }) {
    if (!sourceAsset.stackId) {
      return;
    }

    if (targetAsset.stackId) {
      await this.stackRepository.merge({ sourceId: sourceAsset.stackId, targetId: targetAsset.stackId });
      await this.stackRepository.delete(sourceAsset.stackId);
    } else {
      await this.assetRepository.update({ id: targetAsset.id, stackId: sourceAsset.stackId });
    }
  }

  private async copySidecar({
    sourceAsset,
    targetAsset,
  }: {
    sourceAsset: { files: AssetFile[] };
    targetAsset: { id: string; files: AssetFile[]; originalPath: string };
  }) {
    const { sidecarFile: sourceFile } = getAssetFiles(sourceAsset.files);
    if (!sourceFile?.path) {
      return;
    }

    const { sidecarFile: targetFile } = getAssetFiles(targetAsset.files ?? []);
    if (targetFile?.path) {
      await this.storageRepository.unlink(targetFile.path);
    }

    await this.storageRepository.copyFile(sourceFile.path, `${targetAsset.originalPath}.xmp`);
    await this.assetRepository.upsertFile({
      assetId: targetAsset.id,
      path: `${targetAsset.originalPath}.xmp`,
      type: AssetFileType.Sidecar,
    });
    await this.jobRepository.queue({ name: JobName.AssetExtractMetadata, data: { id: targetAsset.id } });
  }

  @OnJob({ name: JobName.AssetDeleteCheck, queue: QueueName.BackgroundTask })
  async handleAssetDeletionCheck(): Promise<JobStatus> {
    const config = await this.getConfig({ withCache: false });
    const trashedDays = config.trash.enabled ? config.trash.days : 0;
    const trashedBefore = DateTime.now()
      .minus(Duration.fromObject({ days: trashedDays }))
      .toJSDate();

    let count = 0;
    for await (const assets of batched(this.assetJobRepository.streamForDeletedJob(trashedBefore))) {
      await this.jobRepository.queueAll(
        assets.map(({ id }) => ({ name: JobName.AssetDelete, data: { id, deleteOnDisk: true } })),
      );
      count += assets.length;
    }
    if (count > 0) {
      this.logger.log(`Automatically queued ${count} expired trash asset(s) for deletion`);
    }

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.AssetDelete, queue: QueueName.BackgroundTask })
  async handleAssetDeletion(job: JobOf<JobName.AssetDelete>): Promise<JobStatus> {
    const { id, deleteOnDisk: isDeleteOnDiskRequest } = job;

    const asset = await this.assetJobRepository.getForAssetDeletion(id);

    if (!asset) {
      return JobStatus.Failed;
    }

    // isOffline is an alias for excluded library assets
    const deleteOnDisk = isDeleteOnDiskRequest && !asset.isOffline;

    if (asset.stack) {
      // asset.stack.assets only includes timeline visible assets and excludes the primary asset
      const remainingStackAssetIds = asset.stack.assets.map((a) => a.id).filter((assetId) => assetId !== id);

      // the primary survives unless it is the asset being deleted
      let remainingCount = remainingStackAssetIds.length;
      if (asset.stack.primaryAssetId !== id) {
        remainingCount++;
      }

      if (remainingCount < 2) {
        // 0 or 1 asset would remain: dissolve the stack so it does not linger as a single-asset stack
        await this.stackRepository.delete(asset.stack.id);
      } else if (asset.stack.primaryAssetId === id) {
        // the primary is being deleted but others remain: promote a new primary
        await this.stackRepository.update(asset.stack.id, {
          id: asset.stack.id,
          primaryAssetId: remainingStackAssetIds[0],
        });
      }
    }

    await this.assetRepository.remove(asset);
    if (!asset.libraryId) {
      await this.userRepository.updateUsage(asset.ownerId, -(asset.exifInfo?.fileSizeInByte || 0));
    }

    await this.eventRepository.emit('AssetDelete', { assetId: id, userId: asset.ownerId });

    // delete the motion if it is not used by another asset
    if (asset.livePhotoVideoId) {
      const count = await this.assetRepository.getLivePhotoCount(asset.livePhotoVideoId);
      if (count === 0) {
        await this.jobRepository.queue({
          name: JobName.AssetDelete,
          data: { id: asset.livePhotoVideoId, deleteOnDisk },
        });
      }
    }

    const assetFiles = getAssetFiles(asset.files ?? []);
    const files = [
      assetFiles.thumbnailFile?.path,
      assetFiles.previewFile?.path,
      assetFiles.fullsizeFile?.path,
      assetFiles.editedFullsizeFile?.path,
      assetFiles.editedPreviewFile?.path,
      assetFiles.editedThumbnailFile?.path,
      assetFiles.encodedVideoFile?.path,
      assetFiles.editedEncodedVideoFile?.path,
    ];

    if (deleteOnDisk) {
      files.push(assetFiles.sidecarFile?.path, asset.originalPath);
    }

    await this.jobRepository.queue({ name: JobName.FileDelete, data: { files: files.filter(Boolean) } });

    return JobStatus.Success;
  }

  async deleteAll(auth: AuthDto, dto: AssetBulkDeleteDto): Promise<void> {
    const { ids, force } = dto;

    await this.requireAccess({ auth, permission: Permission.AssetDelete, ids });
    await this.assetRepository.updateAll(ids, {
      deletedAt: new Date(),
      status: force ? AssetStatus.Deleted : AssetStatus.Trashed,
    });
    this.resourceRepository.send({
      userIds: [auth.user.id],
      changed: [Resource.assets(), ...ASSET_VISIBILITY_DEPENDENT_PATHS],
    });
    await this.eventRepository.emit(force ? 'AssetDeleteAll' : 'AssetTrashAll', {
      assetIds: ids,
      userId: auth.user.id,
    });
  }

  async getMetadata(auth: AuthDto, id: string): Promise<AssetMetadataResponseDto[]> {
    await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [id] });
    return this.assetRepository.getMetadata(id);
  }

  async getOcr(auth: AuthDto, id: string): Promise<AssetOcrResponseDto[]> {
    await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [id] });
    const ocr = await this.ocrRepository.getByAssetId(id);
    const asset = await this.assetRepository.getForOcr(id);

    if (!asset) {
      throw new BadRequestException('Asset not found');
    }

    const dimensions = getDimensions({
      exifImageHeight: asset.exifImageHeight,
      exifImageWidth: asset.exifImageWidth,
      orientation: asset.orientation,
    });

    return ocr.map((item) => transformOcrBoundingBox(item, asset.edits, dimensions));
  }

  async upsertBulkMetadata(auth: AuthDto, dto: AssetMetadataBulkUpsertDto): Promise<AssetMetadataBulkResponseDto[]> {
    await this.requireAccess({ auth, permission: Permission.AssetUpdate, ids: dto.items.map((item) => item.assetId) });

    const uniqueKeys = new Set<string>();
    for (const item of dto.items) {
      const key = `(${item.assetId}, ${item.key})`;
      if (uniqueKeys.has(key)) {
        throw new BadRequestException(`Duplicate items are not allowed: "${key}"`);
      }

      uniqueKeys.add(key);
    }

    return this.assetRepository.upsertBulkMetadata(dto.items);
  }

  async upsertMetadata(auth: AuthDto, id: string, dto: AssetMetadataUpsertDto): Promise<AssetMetadataResponseDto[]> {
    await this.requireAccess({ auth, permission: Permission.AssetUpdate, ids: [id] });

    const uniqueKeys = new Set<string>();
    for (const { key } of dto.items) {
      if (uniqueKeys.has(key)) {
        throw new BadRequestException(`Duplicate items are not allowed: "${key}"`);
      }

      uniqueKeys.add(key);
    }

    return this.assetRepository.upsertMetadata(id, dto.items);
  }

  async getMetadataByKey(auth: AuthDto, id: string, key: string): Promise<AssetMetadataResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [id] });

    const item = await this.assetRepository.getMetadataByKey(id, key);
    if (!item) {
      throw new BadRequestException(`Metadata with key "${key}" not found for asset with id "${id}"`);
    }
    return item;
  }

  async deleteMetadataByKey(auth: AuthDto, id: string, key: string): Promise<void> {
    await this.requireAccess({ auth, permission: Permission.AssetUpdate, ids: [id] });
    await this.assetRepository.deleteMetadataByKey(id, key);
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.asset({ id })] });
  }

  async deleteBulkMetadata(auth: AuthDto, dto: AssetMetadataBulkDeleteDto) {
    await this.requireAccess({ auth, permission: Permission.AssetUpdate, ids: dto.items.map((item) => item.assetId) });
    await this.assetRepository.deleteBulkMetadata(dto.items);
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.assets()] });
  }

  async run(auth: AuthDto, dto: AssetJobsDto) {
    await this.requireAccess({ auth, permission: Permission.AssetUpdate, ids: dto.assetIds });

    const jobs: JobItem[] = [];

    for (const id of dto.assetIds) {
      switch (dto.name) {
        case AssetJobName.REFRESH_FACES: {
          jobs.push({ name: JobName.AssetDetectFaces, data: { id } });
          break;
        }

        case AssetJobName.REFRESH_METADATA: {
          jobs.push({ name: JobName.AssetExtractMetadata, data: { id } });
          break;
        }

        case AssetJobName.REGENERATE_THUMBNAIL: {
          jobs.push({ name: JobName.AssetGenerateThumbnails, data: { id } });
          break;
        }

        case AssetJobName.TRANSCODE_VIDEO: {
          jobs.push({ name: JobName.AssetEncodeVideo, data: { id } });
          break;
        }
      }
    }

    await this.jobRepository.queueAll(jobs);
  }

  private findOrFail(id: string) {
    return findOrFail(() => this.assetRepository.getById(id), 'Asset');
  }

  private async updateExif(dto: {
    id: string;
    description?: string;
    dateTimeOriginal?: string;
    latitude?: number;
    longitude?: number;
    rating?: number | null;
  }) {
    const { id, description, dateTimeOriginal, latitude, longitude, rating } = dto;
    const writes = omitBy(
      {
        description,
        dateTimeOriginal,
        timeZone: extractTimeZone(dateTimeOriginal)?.name,
        latitude,
        longitude,
        rating,
      },
      isUndefined,
    );

    if (Object.keys(writes).length === 0) {
      return false;
    }

    await this.assetRepository.upsertExif({
      exif: updateLockedColumns({
        assetId: id,
        ...writes,
      }),
      lockedPropertiesBehavior: 'append',
    });
    await this.jobRepository.queue({ name: JobName.SidecarWrite, data: { id } });
    return true;
  }

  async getAssetEdits(auth: AuthDto, id: string): Promise<AssetEditsResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [id] });
    const edits = await this.assetEditRepository.getAll(id);

    return {
      assetId: id,
      edits,
    };
  }

  async editAsset(auth: AuthDto, id: string, dto: AssetEditsCreateDto): Promise<AssetEditsResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetEditCreate, ids: [id] });

    const asset = await this.assetRepository.getForEdit(id);
    if (!asset) {
      throw new BadRequestException('Asset not found');
    }

    if (asset.type !== AssetType.Image && asset.type !== AssetType.Video) {
      throw new BadRequestException('Only images and videos can be edited');
    }

    const isRotateOnly = dto.edits.every((edit) => edit.action === AssetEditAction.Rotate);
    if ((asset.type === AssetType.Video || asset.livePhotoVideoId) && !isRotateOnly) {
      throw new BadRequestException('Videos and live photos can only be rotated');
    }

    if (isPanorama(asset)) {
      throw new BadRequestException('Editing panorama images is not supported');
    }

    if (asset.originalPath?.toLowerCase().endsWith('.gif')) {
      throw new BadRequestException('Editing GIF images is not supported');
    }

    if (asset.originalPath?.toLowerCase().endsWith('.svg')) {
      throw new BadRequestException('Editing SVG images is not supported');
    }

    // check that crop parameters will not go out of bounds
    const { width: assetWidth, height: assetHeight } = getDimensions(asset);

    if (!assetWidth || !assetHeight) {
      throw new BadRequestException('Asset dimensions are not available for editing');
    }

    const edits = dto.edits as AssetEditActionItem[];
    const crop = edits.find((e) => e.action === AssetEditAction.Crop);
    if (crop) {
      if (edits[0].action !== AssetEditAction.Crop) {
        throw new BadRequestException('Crop action must be the first edit action');
      }

      // check that crop parameters will not go out of bounds
      const { width: assetWidth, height: assetHeight } = getDimensions(asset);

      if (!assetWidth || !assetHeight) {
        throw new BadRequestException('Asset dimensions are not available for editing');
      }

      const { x, y, width, height } = crop.parameters;
      if (x + width > assetWidth || y + height > assetHeight) {
        throw new BadRequestException('Crop parameters are out of bounds');
      }
    }

    if (asset.livePhotoVideoId) {
      await this.replaceEdits(asset.livePhotoVideoId, edits);
    }
    const newEdits = await this.replaceEdits(id, edits);
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.asset({ id })] });

    // Return the asset and its applied edits
    return {
      assetId: id,
      edits: newEdits,
    };
  }

  async removeAssetEdits(auth: AuthDto, id: string): Promise<void> {
    await this.requireAccess({ auth, permission: Permission.AssetEditDelete, ids: [id] });

    const asset = await this.assetRepository.getById(id);
    if (!asset) {
      throw new BadRequestException('Asset not found');
    }

    if (asset.livePhotoVideoId) {
      await this.replaceEdits(asset.livePhotoVideoId, []);
    }
    await this.replaceEdits(id, []);
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.asset({ id })] });
  }

  /** Turns the original file where its format can say which way up it is, and otherwise keeps the turn as an edit. */
  async rotateAsset(auth: AuthDto, id: string, dto: AssetRotateDto): Promise<AssetRotateResponseDto> {
    const angle = dto.angle as RotationAngle;
    await this.requireAccess({ auth, permission: Permission.AssetEditCreate, ids: [id] });
    await using _lock = await this.lockRepository.lock(`rotate:${id}`);

    const asset = await this.assetRepository.getForEdit(id);
    if (!asset) {
      throw new BadRequestException('Asset not found');
    }
    if (isPanorama(asset)) {
      throw new BadRequestException('Rotating panorama images is not supported');
    }

    const edits = await this.assetEditRepository.getAll(id);
    const originals = edits.length === 0 ? await this.getRotatableOriginals(asset, angle) : [];
    if (originals.length === 0) {
      const rotated = rotateEdits(edits as AssetEditActionItem[], angle);
      await (rotated.length === 0 ? this.removeAssetEdits(auth, id) : this.editAsset(auth, id, { edits: rotated }));
      return { checksum: asset.checksum.toString('base64'), patches: [] };
    }

    let checksum = asset.checksum;
    for (const original of originals) {
      checksum = await this.rotateOriginal(original.asset, original.patches, angle);
    }
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.asset({ id })] });

    return {
      checksum: checksum.toString('base64'),
      patches: originals.at(-1)!.patches.map(({ position, length, bytes }) => ({
        position,
        length,
        bytes: bytes.toString('base64'),
      })),
    };
  }

  /** The files to change, with the asset's own last, or none unless all of them can be. */
  private async getRotatableOriginals(asset: EditableAsset, angle: RotationAngle): Promise<RotatableOriginal[]> {
    const rotation = await this.getRotation(asset.originalPath, angle);
    if (!rotation) {
      return [];
    }

    const original = { asset, patches: rotation.patches };
    if (!asset.livePhotoVideoId || rotation.hasClip) {
      return [original];
    }

    const video = await this.assetRepository.getForEdit(asset.livePhotoVideoId);
    if (!video || StorageCore.isAndroidMotionPath(video.originalPath)) {
      return [];
    }
    const videoRotation = await this.getRotation(video.originalPath, angle);
    return videoRotation ? [{ asset: video, patches: videoRotation.patches }, original] : [];
  }

  private async getRotation(path: string, angle: RotationAngle) {
    const { size } = await this.storageRepository.stat(path);
    const read = (position: number, length: number) =>
      this.storageRepository.readFile(path, { buffer: Buffer.alloc(length), position, length });
    return getRotationPatches({ size, read }, angle);
  }

  private async rotateOriginal(asset: EditableAsset, patches: FilePatch[], angle: RotationAngle): Promise<Buffer> {
    const { id, originalPath } = asset;
    const { atime, mtime } = await this.storageRepository.stat(originalPath);

    let checksum = asset.checksum;
    if (asset.checksumAlgorithm === ChecksumAlgorithm.sha1File) {
      const { before, after } = await this.cryptoRepository.hashPatchedFile(originalPath, patches);
      if (!before.equals(asset.checksum)) {
        throw new BadRequestException('The original file is not the one that was uploaded');
      }
      checksum = after;
      await this.replaceChecksum(id, before, after);
    }

    try {
      await this.storageRepository.patchFile(originalPath, patches);
    } catch (error) {
      if (!checksum.equals(asset.checksum)) {
        await this.assetRepository.replaceChecksum(id, checksum, asset.checksum);
      }
      throw error;
    }
    // Backups notice a new modified time, while the date of a photo without one of its own stays put.
    await this.storageRepository.utimes(originalPath, atime, new Date(mtime.getTime() + 1000));

    const { sidecarFile, encodedVideoFile } = getAssetFiles(asset.files);
    if (sidecarFile) {
      const sidecarPatches = getXmpPatches(await this.storageRepository.readFile(sidecarFile.path), angle);
      await this.storageRepository.patchFile(sidecarFile.path, sidecarPatches);
    }
    if (encodedVideoFile) {
      const encoded = await this.getRotation(encodedVideoFile.path, angle);
      await (encoded
        ? this.storageRepository.patchFile(encodedVideoFile.path, encoded.patches)
        : this.jobRepository.queue({ name: JobName.AssetEncodeVideo, data: { id } }));
    }
    await this.personRepository.rotateFaces(id, angle);
    await this.jobRepository.queue({ name: JobName.AssetExtractMetadata, data: { id, source: 'rotate' } });
    return checksum;
  }

  private async replaceChecksum(id: string, from: Buffer, to: Buffer) {
    try {
      await this.assetRepository.replaceChecksum(id, from, to);
    } catch (error) {
      if (isAssetChecksumConstraint(error)) {
        throw new BadRequestException('You already have this photo or video turned that way');
      }
      throw error;
    }
  }

  private async replaceEdits(id: string, edits: AssetEditActionItem[]) {
    const newEdits = await this.assetEditRepository.replaceAll(id, edits);
    await this.jobRepository.queue({ name: JobName.AssetEditThumbnailGeneration, data: { id } });
    return newEdits;
  }
}
