import type { PresetParts } from '@immich/edit-model';
import {
  Column,
  CreateDateColumn,
  ForeignKeyColumn,
  Index,
  PrimaryGeneratedColumn,
  Table,
  Timestamp,
  UpdateDateColumn,
  type Generated,
} from '@immich/sql-tools';
import { UserTable } from 'src/schema/tables/user.table.js';

/** Immich fork: presets, per user. Applying one copies its parts into an edit; nothing links them. */
@Table('fotufilm_preset')
@Index({ name: 'fotufilm_preset_one_default_idx', columns: ['ownerId'], unique: true, where: '"isDefault" = true' })
export class FotufilmPresetTable {
  @PrimaryGeneratedColumn()
  id!: Generated<string>;

  @ForeignKeyColumn(() => UserTable, { onUpdate: 'CASCADE', onDelete: 'CASCADE', nullable: false })
  ownerId!: string;

  /** Generated once at first save unless typed; new parts never change it. */
  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'boolean', default: false })
  nameTyped!: Generated<boolean>;

  /** Recomputed from the parts on every save. */
  @Column({ type: 'text' })
  description!: string;

  /** Copied into an original with no edit when it is first opened; one per user. */
  @Column({ type: 'boolean', default: false })
  isDefault!: Generated<boolean>;

  @Column({ type: 'jsonb' })
  parts!: PresetParts;

  @CreateDateColumn()
  createdAt!: Generated<Timestamp>;

  @UpdateDateColumn()
  updatedAt!: Generated<Timestamp>;
}
