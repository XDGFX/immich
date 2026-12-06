import type { Edit, SyncLeaf } from '@immich/edit-model';
import {
  Column,
  CreateDateColumn,
  ForeignKeyColumn,
  PrimaryGeneratedColumn,
  Table,
  Timestamp,
  type Generated,
} from '@immich/sql-tools';
import { FotufilmSyncStatus } from 'src/dtos/fotufilm-sync.dto.js';
import { UserTable } from 'src/schema/tables/user.table.js';

/** Immich fork: a sync, one original's edit copied onto others by a background job. */
@Table('fotufilm_sync')
export class FotufilmSyncTable {
  @PrimaryGeneratedColumn()
  id!: Generated<string>;

  @ForeignKeyColumn(() => UserTable, { onUpdate: 'CASCADE', onDelete: 'CASCADE', nullable: false })
  ownerId!: string;

  /** The original whose edit is copied; not a foreign key, so the sync outlives it. */
  @Column({ type: 'uuid' })
  sourceId!: string;

  @Column({ type: 'jsonb' })
  parts!: SyncLeaf[];

  /** The source's edit as the editor showed it when the sync started. */
  @Column({ type: 'jsonb' })
  sourceEdit!: Edit;

  @Column({ type: 'text' })
  status!: FotufilmSyncStatus;

  @CreateDateColumn()
  createdAt!: Generated<Timestamp>;

  @Column({ type: 'timestamp with time zone', nullable: true })
  endedAt!: Timestamp | null;
}
