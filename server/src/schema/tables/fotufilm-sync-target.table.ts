import type { Edit } from '@immich/edit-model';
import { Column, ForeignKeyColumn, Table } from '@immich/sql-tools';
import { FotufilmSyncTargetState } from 'src/dtos/fotufilm-sync.dto.js';
import { AssetTable } from 'src/schema/tables/asset.table.js';
import { FotufilmSyncTable } from 'src/schema/tables/fotufilm-sync.table.js';

/**
A target's edits as they were when the sync wrote to it, read in the same locked step as the write.
`createdSidecar` is there when the target had no sidecar and the sync's save made one: that file's
digest, by which undo knows it may remove it again.
*/
export type SyncSnapshot = { edits: Edit[]; currentId: string | null; createdSidecar?: string };

/** Immich fork: one original a sync copies onto, and where it is. */
@Table('fotufilm_sync_target')
export class FotufilmSyncTargetTable {
  @ForeignKeyColumn(() => FotufilmSyncTable, {
    onDelete: 'CASCADE',
    onUpdate: 'CASCADE',
    nullable: false,
    primary: true,
  })
  syncId!: string;

  @ForeignKeyColumn(() => AssetTable, { onDelete: 'CASCADE', onUpdate: 'CASCADE', nullable: false, primary: true })
  assetId!: string;

  /** Targets are synced in this order. */
  @Column({ type: 'integer' })
  position!: number;

  @Column({ type: 'text' })
  state!: FotufilmSyncTargetState;

  /** The id of the edit the sync saves to this target, fixed when the sync starts. */
  @Column({ type: 'text' })
  editId!: string;

  /** Taken with the write; null until then. */
  @Column({ type: 'jsonb', nullable: true })
  before!: SyncSnapshot | null;

  /** Why the target failed, or why undo left it as it is. */
  @Column({ type: 'text', nullable: true })
  error!: string | null;
}
