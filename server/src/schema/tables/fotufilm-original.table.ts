import { Column, ForeignKeyColumn, Table, Timestamp } from '@immich/sql-tools';
import { AssetTable } from 'src/schema/tables/asset.table.js';

export type RenderFailure = { code: string; message: string };
export type LightroomSeen = Record<string, string>;
export type ProfileFallbackRecord = { profile: string; code: string; reason: string };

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

  /** Why the current edit's render last failed, refused or unreachable; null once a render succeeds. */
  @Column({ type: 'jsonb', nullable: true })
  renderFailure!: RenderFailure | null;

  /**
  The `crs:` digest last seen of each Lightroom source, by source name: a sidecar's file name, or
  the original's own for an embedded edit. A digest that differs marks the Lightroom edit as new.
  Only the database holds it, never the sidecar.
  */
  @Column({ type: 'jsonb', nullable: true })
  lightroomSeen!: LightroomSeen | null;

  /** The camera profile the current edit's last render could not use, so Camera default was rendered. */
  @Column({ type: 'jsonb', nullable: true })
  profileFallback!: ProfileFallbackRecord | null;
}
