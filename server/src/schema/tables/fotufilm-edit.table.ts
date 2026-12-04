import type { Edit } from '@immich/edit-model';
import {
  Column,
  CreateDateColumn,
  ForeignKeyColumn,
  PrimaryColumn,
  Table,
  Timestamp,
  UpdateDateColumn,
  type Generated,
} from '@immich/sql-tools';
import { AssetTable } from 'src/schema/tables/asset.table.js';

/** Immich fork: every edit of every original, cached from its sidecar (ADR 0002). */
@Table('fotufilm_edit')
export class FotufilmEditTable {
  @ForeignKeyColumn(() => AssetTable, { onDelete: 'CASCADE', onUpdate: 'CASCADE', nullable: false, primary: true })
  assetId!: string;

  @PrimaryColumn({ type: 'text' })
  editId!: string;

  @Column({ type: 'jsonb' })
  edit!: Edit;

  /** The edit's place in the sidecar's ff:Edits list. */
  @Column({ type: 'integer' })
  sequence!: number;

  @Column({ type: 'boolean', default: false })
  isCurrent!: Generated<boolean>;

  @CreateDateColumn()
  createdAt!: Generated<Timestamp>;

  @UpdateDateColumn()
  updatedAt!: Generated<Timestamp>;
}
