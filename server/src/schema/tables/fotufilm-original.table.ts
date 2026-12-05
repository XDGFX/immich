import { Column, ForeignKeyColumn, Table, Timestamp } from '@immich/sql-tools';
import { AssetTable } from 'src/schema/tables/asset.table.js';

export type RenderFailure = { code: string; message: string };

/** Immich fork: what the fork knows about an original's sidecar, beside its cached edits. */
@Table('fotufilm_original')
export class FotufilmOriginalTable {
  @ForeignKeyColumn(() => AssetTable, { onDelete: 'CASCADE', onUpdate: 'CASCADE', nullable: false, primary: true })
  assetId!: string;

  /** Why the sidecar's ff: could not be read; null when it could. The cached edits are kept. */
  @Column({ type: 'text', nullable: true })
  unreadableReason!: string | null;

  /** The sidecar's modification time when it was last read or written, to skip unchanged ones on a scan. */
  @Column({ type: 'timestamp with time zone', nullable: true })
  sidecarModifiedAt!: Timestamp | null;

  /** Why immich-render last refused to render the current edit for good; null once a render succeeds. */
  @Column({ type: 'jsonb', nullable: true })
  renderFailure!: RenderFailure | null;
}
