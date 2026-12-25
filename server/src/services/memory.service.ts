import { Injectable } from '@nestjs/common';
import { once, shuffle } from 'lodash-es';
import { DateTime } from 'luxon';
import { Memory } from 'src/database.js';
import { OnJob } from 'src/decorators.js';
import { BulkIdResponseDto, BulkIdsDto } from 'src/dtos/asset-ids.response.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import {
  MemoryCreateDto,
  MemoryResponseDto,
  MemorySearchDto,
  MemoryUpdateDto,
  mapMemory,
} from 'src/dtos/memory.dto.js';
import { DatabaseLock, JobName, MemoryType, Permission, QueueName, SystemMetadataKey } from 'src/enum.js';
import { loadAppeal, type Appeal, type SharedAppeal } from 'src/memories/appeal.js';
import { isMemoryModel } from 'src/memories/clip-model.js';
import { daysBetween } from 'src/memories/days.js';
import { hideFromCards } from 'src/memories/hide-person.js';
import { historyEntry, pruneHistory } from 'src/memories/history.js';
import { backHere } from 'src/memories/kinds/back-here.js';
import { memoryKinds } from 'src/memories/kinds/index.js';
import { loadLibrary } from 'src/memories/library.js';
import { MemoryLane, type MemoryContext, type MemoryKind, type MemoryPhoto } from 'src/memories/memory-kind.js';
import { loadPaperworkCheck, type PaperworkCheck } from 'src/memories/paperwork.js';
import { newPhotoPicker } from 'src/memories/photo-picker.js';
import { findRenames } from 'src/memories/rename-memories.js';
import { selectMemories } from 'src/memories/select-memories.js';
import { learnTaste } from 'src/memories/taste.js';
import { tidyName } from 'src/memories/titles.js';
import { type YearMonthDay } from 'src/repositories/asset.repository.js';
import { Resource } from 'src/resource-paths.js';
import { BaseService } from 'src/services/base.service.js';
import type { CollectionData, JobOf } from 'src/types.js';
import { addAssets, removeAssets } from 'src/utils/asset.util.js';
import { findOrFail, isSmartSearchEnabled } from 'src/utils/misc.js';

const DAYS = 3;
const DAYS_UNTIL_BIRTHDAY = 3;
const BIRTHDAY_MEMORY_ASSETS_PER_YEAR = 5;
const MEMORY_ASSET_LIMIT = 25;

@Injectable()
export class MemoryService extends BaseService {
  @OnJob({ name: JobName.MemoryGenerate, queue: QueueName.BackgroundTask })
  async onMemoriesCreate() {
    const users = await this.userRepository.getList({ withDeleted: false });

    await this.databaseRepository.withLock(DatabaseLock.MemoryCreation, async () => {
      const state = await this.systemMetadataRepository.get(SystemMetadataKey.MemoriesState);
      const start = DateTime.utc().startOf('day').minus({ days: DAYS });
      const lastOnThisDayDate = state?.lastOnThisDayDate ? DateTime.fromISO(state.lastOnThisDayDate) : start;

      // generate a memory +/- X days from today
      for (let i = 0; i <= DAYS * 2; i++) {
        const target = start.plus({ days: i });
        if (lastOnThisDayDate >= target) {
          continue;
        }

        this.logger.log(`Creating birthday memories for ${target.toISO()}`);
        try {
          await Promise.all(users.map((owner) => this.createBirthdayMemories(owner.id, target)));
        } catch (error) {
          this.logger.error(`Failed to create memories for ${target.toISO()}: ${error}`);
        }
        // update system metadata even when there is an error to minimize the chance of duplicates
        await this.systemMetadataRepository.set(SystemMetadataKey.MemoriesState, {
          ...state,
          lastOnThisDayDate: target.toISO(),
        });
      }

      const targets = Array.from({ length: DAYS * 2 + 1 }, (_, day) => start.plus({ days: day }));
      await this.createCollections(
        users.map(({ id }) => id),
        targets,
        memoryKinds,
      );
    });
  }

  /** Runs soon after an upload; the nightly job makes the same card if this one is missed. */
  @OnJob({ name: JobName.MemoryBackHere, queue: QueueName.BackgroundTask })
  async onMemoryBackHere({ ownerId }: JobOf<JobName.MemoryBackHere>) {
    await this.databaseRepository.withLock(DatabaseLock.MemoryCreation, () =>
      this.createCollections([ownerId], [DateTime.utc().startOf('day')], [backHere]),
    );
  }

  /** Adds the cards due on each day; safe to repeat. The caller holds the `MemoryCreation` lock. */
  private async createCollections(ownerIds: string[], targets: DateTime<true>[], kinds: MemoryKind[]) {
    const { machineLearning } = await this.getConfig({ withCache: false });
    const clipModel = isSmartSearchEnabled(machineLearning) ? machineLearning.clip.modelName : undefined;
    const loadPaperwork = once(() => this.loadPaperworkCheck(clipModel));
    const loadSharedAppeal = once(() => this.loadAppeal(clipModel));
    const loadEmbeddings = async (assetIds: string[]) => {
      const rows = await this.memoryRepository.getEmbeddings(assetIds);
      return new Map(rows.map(({ assetId, embedding }) => [assetId, JSON.parse(embedding) as number[]]));
    };
    const today = DateTime.utc().toISODate();
    for (const ownerId of ownerIds) {
      try {
        const loaded = await loadLibrary({ memory: this.memoryRepository, user: this.userRepository }, ownerId, {
          encode:
            clipModel && isMemoryModel(clipModel)
              ? (text) => this.machineLearningRepository.encodeText(text, { modelName: clipModel })
              : undefined,
          onFailure: (error) =>
            this.logger.warn(`More covers than needed are avoided, as looking for people in photos failed: ${error}`),
        });
        // a face may have been recognised as a hidden person's since the cards were made
        this.sendCardChanges(ownerId, await hideFromCards(this.memoryRepository, ownerId, loaded));
        const context = {
          ownerId,
          library: loaded.library,
          picker: newPhotoPicker(
            loadEmbeddings,
            loadPaperwork,
            once(async () => this.learnTaste(await loadSharedAppeal(), loaded.library.photos, loadEmbeddings)),
          ),
          clipModel,
          repositories: {
            memory: this.memoryRepository,
            machineLearning: this.machineLearningRepository,
            systemMetadata: this.systemMetadataRepository,
          },
        };
        for (const target of targets) {
          const daysAway = daysBetween(DateTime.now().toISODate(), target.toISODate());
          // random picks fill the lane, which is of no use on a day that has gone
          const due = kinds.filter(
            ({ lane, daysAhead = Infinity, todayOnly }) =>
              daysAway <= daysAhead &&
              (daysAway >= 0 || lane !== MemoryLane.RandomPick) &&
              (!todayOnly || target.toISODate() === today),
          );
          await this.createCollectionsFor({ ...context, target }, due);
        }
      } catch (error) {
        this.logger.error(`Failed to create memory cards for user ${ownerId}: ${error}`);
      }
    }
  }

  private async loadPaperworkCheck(modelName?: string): Promise<PaperworkCheck> {
    if (!modelName || !isMemoryModel(modelName)) {
      return () => false;
    }
    return loadPaperworkCheck((text) => this.machineLearningRepository.encodeText(text, { modelName }), {
      onFailure: (error) => this.logger.warn(`Paperwork may show in memory cards, as its check failed: ${error}`),
    });
  }

  private async loadAppeal(modelName?: string) {
    if (!modelName || !isMemoryModel(modelName)) {
      return;
    }
    return loadAppeal((text) => this.machineLearningRepository.encodeText(text, { modelName }), {
      onFailure: (error) => this.logger.warn(`Memory cards are made without judging photos, as that failed: ${error}`),
    });
  }

  private async learnTaste(
    appeal: SharedAppeal | undefined,
    photos: MemoryPhoto[],
    loadEmbeddings: (assetIds: string[]) => Promise<Map<string, number[]>>,
  ): Promise<Appeal | undefined> {
    try {
      return appeal && (await learnTaste(appeal, photos, loadEmbeddings));
    } catch (error) {
      this.logger.warn(`Memory cards are made without the user's own taste, as learning it failed: ${error}`);
      return appeal;
    }
  }

  private async createCollectionsFor(context: MemoryContext, kinds: MemoryKind[]) {
    const { ownerId, target } = context;
    const day = target.toISODate();
    const histories = (await this.systemMetadataRepository.get(SystemMetadataKey.MemoriesHistory)) ?? {};
    const history = pruneHistory(histories[ownerId] ?? {}, target);
    const onError = (kind: MemoryKind, error: unknown) =>
      this.logger.error(`Failed to create ${kind.name} memories for ${day}: ${error}`);
    for (const { memoryId, title } of await findRenames({ context, kinds, history, onError })) {
      await this.renameMemory(memoryId, title);
    }

    // a card may start the day before its target
    const active = await this.memoryRepository.getActive(ownerId, target.minus({ days: 1 }).toJSDate());
    const selected = await selectMemories({
      context,
      kinds,
      history,
      active: active.map(({ id, assetIds, isSaved, data, showAt, hideAt }) => {
        const { rank, kind, title, personId, year } = data as Partial<CollectionData>;
        return {
          id,
          assetIds,
          isSaved,
          rank,
          kind,
          title,
          personId,
          year,
          from: showAt.toISOString().slice(0, 10),
          to: hideAt.toISOString().slice(0, 10),
        };
      }),
      onError,
    });

    for (const { kind, candidate, picked, rank, replaces, cutsShort } of selected) {
      const { key, title, subtitle, personId, memoryAt, showDays, showFrom = target } = candidate;
      const memoryId = crypto.randomUUID();
      history[key] = { ...historyEntry(kind, candidate, day, picked.assetIds), memoryId };
      await this.systemMetadataRepository.set(SystemMetadataKey.MemoriesHistory, { ...histories, [ownerId]: history });
      await this.memoryRepository.create(
        {
          id: memoryId,
          ownerId,
          type: MemoryType.Collection,
          data: {
            kind: kind.name,
            title,
            subtitle,
            personId,
            rank,
            coverAssetId: picked.coverAssetId,
            year: memoryAt.getUTCFullYear(),
          } satisfies CollectionData,
          memoryAt,
          showAt: showFrom.toISO(),
          hideAt: showFrom
            .plus({ days: showDays - 1 })
            .endOf('day')
            .toISO(),
          // the app announces the best new card it has not seen, and a card that only fills the lane isn't news
          seenAt: kind.lane === MemoryLane.RandomPick ? new Date() : undefined,
        },
        new Set(picked.assetIds),
      );
      await this.deleteReplaced(ownerId, replaces);
      for (const id of cutsShort) {
        await this.memoryRepository.update(id, { hideAt: showFrom.minus({ days: 1 }).endOf('day').toISO() });
        this.sendMemoryChange(ownerId, id);
      }
    }
  }

  private async deleteReplaced(ownerId: string, ids: string[]) {
    if (ids.length === 0) {
      return;
    }
    const deleted = await this.memoryRepository.deleteUnsaved(ids);
    if (deleted.length > 0) {
      this.resourceRepository.send({ userIds: [ownerId], deleted: deleted.map(({ id }) => Resource.memory({ id })) });
    }
  }

  private async renameMemory(id: string, title: string) {
    const memory = await this.memoryRepository.get(id);
    const data = memory?.data as CollectionData | undefined;
    if (!data || data.title === title) {
      return;
    }
    // a card with no subtitle has the date for its title
    const subtitle = data.subtitle ?? data.title;
    const { ownerId } = await this.memoryRepository.update(id, {
      data: { ...data, title, subtitle, personId: undefined } satisfies CollectionData,
    });
    this.sendMemoryChange(ownerId, id);
  }

  private async createBirthdayMemories(ownerId: string, target: DateTime) {
    const people = await this.personRepository.forBirthdayMemories(ownerId, target);
    if (people.length === 0) {
      return;
    }

    const showAt = target.minus({ days: DAYS_UNTIL_BIRTHDAY }).startOf('day').toISO();
    const hideAt = target.endOf('day').toISO();

    await Promise.all(
      people.map(async ({ personGroupId, name, birthDate }) => {
        const assets = await this.getBirthdayAssets(ownerId, personGroupId, birthDate, target);
        if (assets.length === 0) {
          return;
        }

        await this.memoryRepository.create(
          {
            ownerId,
            type: MemoryType.Birthday,
            data: { personId: personGroupId, personName: tidyName(name), year: birthDate.year },
            memoryAt: target.startOf('day').toISO()!,
            showAt,
            hideAt,
          },
          new Set(assets.map(({ id }) => id)),
        );
      }),
    );
  }

  private async getBirthdayAssets(
    ownerId: string,
    personGroupId: string,
    birthDate: YearMonthDay,
    until: YearMonthDay,
  ) {
    const years = await this.memoryRepository.getPersonBirthdayYears(ownerId, personGroupId, birthDate, until);
    if (years.length === 0) {
      return [];
    }

    let birthdayYears = years;
    let assetsPerYear = Math.min(BIRTHDAY_MEMORY_ASSETS_PER_YEAR, Math.floor(MEMORY_ASSET_LIMIT / years.length));

    // Select random birthdays if there are more than 25 birthdays with assets
    if (years.length > MEMORY_ASSET_LIMIT) {
      birthdayYears = shuffle(years)
        .slice(0, MEMORY_ASSET_LIMIT)
        .sort((a, b) => b - a);
      assetsPerYear = 1;
    }

    const assets = await Promise.all(
      birthdayYears.map((year) =>
        this.memoryRepository.getPersonAssetsByDate(ownerId, personGroupId, { ...birthDate, year }, assetsPerYear),
      ),
    );

    return assets.flat();
  }

  @OnJob({ name: JobName.MemoryCleanup, queue: QueueName.BackgroundTask })
  async onMemoriesCleanup() {
    await this.memoryRepository.cleanup();
  }

  async search(auth: AuthDto, dto: MemorySearchDto) {
    const memories = await this.memoryRepository.search(auth.user.id, dto);
    return memories
      .filter((memory: Memory) => memory.assets && memory.assets.length > 0)
      .map((memory: Memory) => mapMemory(memory, auth));
  }

  statistics(auth: AuthDto, dto: MemorySearchDto) {
    return this.memoryRepository.statistics(auth.user.id, dto);
  }

  async get(auth: AuthDto, id: string): Promise<MemoryResponseDto> {
    await this.requireAccess({ auth, permission: Permission.MemoryRead, ids: [id] });
    const memory = await this.findOrFail(id);
    return mapMemory(memory, auth);
  }

  async create(auth: AuthDto, dto: MemoryCreateDto) {
    const assetIds = dto.assetIds || [];
    const allowedAssetIds = await this.checkAccess({
      auth,
      permission: Permission.AssetUpdate,
      ids: assetIds,
    });
    const memory = await this.memoryRepository.create(
      {
        ownerId: auth.user.id,
        type: dto.type,
        data: dto.data,
        isSaved: dto.isSaved,
        memoryAt: dto.memoryAt,
        showAt: dto.showAt,
        hideAt: dto.hideAt,
        seenAt: dto.seenAt,
      },
      allowedAssetIds,
    );
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.memories()] });

    return mapMemory(memory, auth);
  }

  async update(auth: AuthDto, id: string, dto: MemoryUpdateDto): Promise<MemoryResponseDto> {
    await this.requireAccess({ auth, permission: Permission.MemoryUpdate, ids: [id] });

    const memory = await this.memoryRepository.update(id, {
      isSaved: dto.isSaved,
      memoryAt: dto.memoryAt,
      seenAt: dto.seenAt,
    });
    this.sendMemoryChange(auth.user.id, id);

    return mapMemory(memory, auth);
  }

  async remove(auth: AuthDto, id: string): Promise<void> {
    await this.requireAccess({ auth, permission: Permission.MemoryDelete, ids: [id] });
    await this.memoryRepository.delete(id);
    this.resourceRepository.send({ userIds: [auth.user.id], deleted: [Resource.memory({ id })] });
  }

  async addAssets(auth: AuthDto, id: string, dto: BulkIdsDto): Promise<BulkIdResponseDto[]> {
    await this.requireAccess({ auth, permission: Permission.MemoryRead, ids: [id] });

    const repos = { access: this.accessRepository, bulk: this.memoryRepository };
    const results = await addAssets(auth, repos, {
      parentId: id,
      assetIds: dto.ids,
      permission: Permission.AssetUpdate,
    });

    const hasSuccess = results.some(({ success }) => success);
    if (hasSuccess) {
      await this.memoryRepository.update(id, { updatedAt: new Date() });
      this.sendMemoryChange(auth.user.id, id);
    }

    return results;
  }

  async removeAssets(auth: AuthDto, id: string, dto: BulkIdsDto): Promise<BulkIdResponseDto[]> {
    await this.requireAccess({ auth, permission: Permission.MemoryUpdate, ids: [id] });

    const repos = { access: this.accessRepository, bulk: this.memoryRepository };
    const results = await removeAssets(auth, repos, {
      parentId: id,
      assetIds: dto.ids,
      canAlwaysRemove: Permission.MemoryDelete,
    });

    const hasSuccess = results.some(({ success }) => success);
    if (hasSuccess) {
      await this.memoryRepository.update(id, { id, updatedAt: new Date() });
      this.sendMemoryChange(auth.user.id, id);
    }

    return results;
  }

  private sendCardChanges(ownerId: string, { changed, deleted }: { changed: string[]; deleted: string[] }) {
    if (changed.length > 0 || deleted.length > 0) {
      this.resourceRepository.send({
        userIds: [ownerId],
        changed: changed.map((id) => Resource.memory({ id })),
        deleted: deleted.map((id) => Resource.memory({ id })),
      });
    }
  }

  private sendMemoryChange(ownerId: string, id: string) {
    this.resourceRepository.send({ userIds: [ownerId], changed: [Resource.memory({ id })] });
  }

  private findOrFail(id: string) {
    return findOrFail(() => this.memoryRepository.get(id), 'Memory');
  }
}
