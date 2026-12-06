import { Injectable } from '@nestjs/common';
import { Insertable, Kysely, Selectable, Updateable } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { FotufilmSyncStatus, FotufilmSyncTargetState } from 'src/dtos/fotufilm-sync.dto.js';
import { AssetType } from 'src/enum.js';
import { DB } from 'src/schema/index.js';
import type { FotufilmSyncTargetTable, SyncSnapshot } from 'src/schema/tables/fotufilm-sync-target.table.js';
import type { FotufilmSyncTable } from 'src/schema/tables/fotufilm-sync.table.js';

export type FotufilmSync = Selectable<FotufilmSyncTable>;
export type FotufilmSyncTarget = Selectable<FotufilmSyncTargetTable>;
export type SyncTargetCandidate = { id: string; ownerId: string; isImage: boolean; isTrashed: boolean };

const UNFINISHED = [FotufilmSyncStatus.Running, FotufilmSyncStatus.Undoing];

/** Immich fork: syncs and their targets. */
@Injectable()
export class FotufilmSyncRepository {
  constructor(@InjectKysely() private db: Kysely<DB>) {}

  /** The assets among `ids` that exist, with what decides whether a sync may write to them. */
  async getCandidates(ids: string[]): Promise<SyncTargetCandidate[]> {
    if (ids.length === 0) {
      return [];
    }
    const rows = await this.db
      .selectFrom('asset')
      .select(['id', 'ownerId', 'type', 'deletedAt'])
      .where('id', 'in', ids)
      .execute();
    return rows.map(({ id, ownerId, type, deletedAt }) => ({
      id,
      ownerId,
      isImage: type === AssetType.Image,
      isTrashed: deletedAt !== null,
    }));
  }

  create(
    sync: Insertable<FotufilmSyncTable>,
    targets: Omit<Insertable<FotufilmSyncTargetTable>, 'syncId'>[],
  ): Promise<FotufilmSync> {
    return this.db.transaction().execute(async (tx) => {
      const created = await tx.insertInto('fotufilm_sync').values(sync).returningAll().executeTakeFirstOrThrow();
      if (targets.length > 0) {
        await tx
          .insertInto('fotufilm_sync_target')
          .values(targets.map((target) => ({ ...target, syncId: created.id })))
          .execute();
      }
      return created;
    });
  }

  get(id: string): Promise<FotufilmSync | undefined> {
    return this.db.selectFrom('fotufilm_sync').selectAll().where('id', '=', id).executeTakeFirst();
  }

  /** The owner's syncs that are running or being undone, or ended since `since`, newest first. */
  getRecent(ownerId: string, since: Date): Promise<FotufilmSync[]> {
    return this.db
      .selectFrom('fotufilm_sync')
      .selectAll()
      .where('ownerId', '=', ownerId)
      .where((eb) => eb.or([eb('status', 'in', UNFINISHED), eb('endedAt', '>=', since)]))
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .execute();
  }

  /** Deletes the syncs that ended before `cutoff`, with their targets and snapshots. An unfinished one is never deleted. */
  async deleteEndedBefore(cutoff: Date): Promise<void> {
    await this.db.deleteFrom('fotufilm_sync').where('endedAt', '<', cutoff).execute();
  }

  /** Syncs a restart may have interrupted: running, being undone, or cancelled with a render still to come. */
  getUnfinished(): Promise<FotufilmSync[]> {
    return this.db
      .selectFrom('fotufilm_sync')
      .selectAll()
      .where((eb) =>
        eb.or([
          eb('status', 'in', UNFINISHED),
          eb.and([eb('status', '=', FotufilmSyncStatus.Cancelled), eb('endedAt', 'is', null)]),
        ]),
      )
      .orderBy('createdAt', 'asc')
      .execute();
  }

  /** Targets still marked rendering become done: their render was queued and the sync is over. */
  async settleRendering(syncId: string): Promise<void> {
    await this.db
      .updateTable('fotufilm_sync_target')
      .set({ state: FotufilmSyncTargetState.Done })
      .where('syncId', '=', syncId)
      .where('state', '=', FotufilmSyncTargetState.Rendering)
      .execute();
  }

  async update(id: string, values: Updateable<FotufilmSyncTable>): Promise<void> {
    await this.db.updateTable('fotufilm_sync').set(values).where('id', '=', id).execute();
  }

  getTargets(syncId: string): Promise<FotufilmSyncTarget[]> {
    return this.db
      .selectFrom('fotufilm_sync_target')
      .selectAll()
      .where('syncId', '=', syncId)
      .orderBy('position', 'asc')
      .execute();
  }

  async getTargetsOf(syncIds: string[]): Promise<FotufilmSyncTarget[]> {
    if (syncIds.length === 0) {
      return [];
    }
    return this.db
      .selectFrom('fotufilm_sync_target')
      .selectAll()
      .where('syncId', 'in', syncIds)
      .orderBy('position', 'asc')
      .execute();
  }

  /**
  Moves a running sync's first queued target to rendering and returns it, unless another target is
  rendering. Only one caller can claim a target, and none once the sync is cancelled or undone.
  */
  async claimNext(syncId: string): Promise<FotufilmSyncTarget | undefined> {
    return this.db.transaction().execute(async (tx) => {
      const sync = await tx
        .selectFrom('fotufilm_sync')
        .select('status')
        .where('id', '=', syncId)
        .forUpdate()
        .executeTakeFirst();
      if (sync?.status !== FotufilmSyncStatus.Running) {
        return;
      }
      const rendering = await tx
        .selectFrom('fotufilm_sync_target')
        .select('assetId')
        .where('syncId', '=', syncId)
        .where('state', '=', FotufilmSyncTargetState.Rendering)
        .executeTakeFirst();
      if (rendering) {
        return;
      }
      const next = await tx
        .selectFrom('fotufilm_sync_target')
        .select('assetId')
        .where('syncId', '=', syncId)
        .where('state', '=', FotufilmSyncTargetState.Queued)
        .orderBy('position', 'asc')
        .limit(1)
        .executeTakeFirst();
      if (!next) {
        return;
      }
      return tx
        .updateTable('fotufilm_sync_target')
        .set({ state: FotufilmSyncTargetState.Rendering })
        .where('syncId', '=', syncId)
        .where('assetId', '=', next.assetId)
        .returningAll()
        .executeTakeFirst();
    });
  }

  async updateTarget(
    syncId: string,
    assetId: string,
    values: Updateable<FotufilmSyncTargetTable>,
    { onlyIn }: { onlyIn?: FotufilmSyncTargetState[] } = {},
  ): Promise<boolean> {
    let query = this.db
      .updateTable('fotufilm_sync_target')
      .set(values)
      .where('syncId', '=', syncId)
      .where('assetId', '=', assetId);
    if (onlyIn) {
      query = query.where('state', 'in', onlyIn);
    }
    const { numUpdatedRows } = await query.executeTakeFirst();
    return numUpdatedRows > 0n;
  }

  /**
  Stores the target's snapshot: what its sidecar held as the sync's save was about to write. The
  save calls this in its locked step, and only while the target does not hold the sync's edit, so a
  snapshot from a save that never happened (a restart) is replaced by the one that counts.
  */
  async setSnapshot(syncId: string, assetId: string, before: SyncSnapshot): Promise<void> {
    await this.db
      .updateTable('fotufilm_sync_target')
      .set({ before })
      .where('syncId', '=', syncId)
      .where('assetId', '=', assetId)
      .execute();
  }

  /**
  The targets among `assetIds` that another of the owner's syncs has yet to finish with: queued or
  rendering in a sync that is running, or any saved target of one being undone.
  */
  async getBusyTargets(ownerId: string, assetIds: string[]): Promise<string[]> {
    if (assetIds.length === 0) {
      return [];
    }
    const rows = await this.db
      .selectFrom('fotufilm_sync_target')
      .innerJoin('fotufilm_sync', 'fotufilm_sync.id', 'fotufilm_sync_target.syncId')
      .select('fotufilm_sync_target.assetId')
      .where('fotufilm_sync.ownerId', '=', ownerId)
      .where('fotufilm_sync_target.assetId', 'in', assetIds)
      .where((eb) =>
        eb.or([
          eb.and([
            eb('fotufilm_sync.status', '=', FotufilmSyncStatus.Running),
            eb('fotufilm_sync_target.state', 'in', [FotufilmSyncTargetState.Queued, FotufilmSyncTargetState.Rendering]),
          ]),
          eb.and([
            eb('fotufilm_sync.status', '=', FotufilmSyncStatus.Undoing),
            eb('fotufilm_sync_target.state', 'in', [FotufilmSyncTargetState.Rendering, FotufilmSyncTargetState.Done]),
          ]),
        ]),
      )
      .execute();
    return [...new Set(rows.map((row) => row.assetId))];
  }

  /** Every queued target of the sync is skipped. */
  async skipQueued(syncId: string): Promise<void> {
    await this.db
      .updateTable('fotufilm_sync_target')
      .set({ state: FotufilmSyncTargetState.Skipped })
      .where('syncId', '=', syncId)
      .where('state', '=', FotufilmSyncTargetState.Queued)
      .execute();
  }

  /** The targets of running or cancelled syncs waiting for this original's render. */
  getRenderingFor(assetId: string): Promise<FotufilmSyncTarget[]> {
    return this.db
      .selectFrom('fotufilm_sync_target')
      .innerJoin('fotufilm_sync', 'fotufilm_sync.id', 'fotufilm_sync_target.syncId')
      .selectAll('fotufilm_sync_target')
      .where('fotufilm_sync_target.assetId', '=', assetId)
      .where('fotufilm_sync_target.state', '=', FotufilmSyncTargetState.Rendering)
      .where('fotufilm_sync.status', 'in', [FotufilmSyncStatus.Running, FotufilmSyncStatus.Cancelled])
      .execute();
  }
}
