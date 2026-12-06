import { Column, ForeignKeyColumn, Table, Timestamp, type Generated } from '@immich/sql-tools';
import { AssetTable } from 'src/schema/tables/asset.table.js';

export type RenderFailure = { code: string; message: string };
export type LightroomSeen = Record<string, string>;
export type FollowFailure = { problems: Array<{ file: string; reason: string }> };
export type ProfileFallbackRecord = { profile: string; code: string; reason: string };
/** `profile` is the lens profile asked for (null: the original's own data); `used` what corrected in its place. */
export type LensFallbackRecord = {
  profile: string | null;
  used: 'built-in' | 'adobe' | 'lensfun' | 'none';
  usedName: string | null;
  code: string;
  reason: string;
};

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

  /** The lens correction the current edit's last render could not use, and what was rendered in its place. */
  @Column({ type: 'jsonb', nullable: true })
  lensFallback!: LensFallbackRecord | null;

  /** When an edit was last saved, by the editor or by sync: the settle rules count from here. */
  @Column({ type: 'timestamp with time zone', nullable: true })
  lastSavedAt!: Timestamp | null;

  /** The save the rendered copy was last written for, or given up on; a later `lastSavedAt` is still to write. */
  @Column({ type: 'timestamp with time zone', nullable: true })
  copySavedAt!: Timestamp | null;

  /** Why the rendered copy of the current edit could not be written; null once one is. */
  @Column({ type: 'jsonb', nullable: true })
  copyFailure!: RenderFailure | null;

  /** How often immich-render could not be reached for the copy of the last save; reset by the next save. */
  @Column({ type: 'integer', default: 0 })
  copyAttempts!: Generated<number>;

  /** The camera profile the rendered copy's render could not use, so it shows Camera default. */
  @Column({ type: 'jsonb', nullable: true })
  copyProfileFallback!: ProfileFallbackRecord | null;

  /** The lens correction the rendered copy's render could not use, and what was rendered in its place. */
  @Column({ type: 'jsonb', nullable: true })
  copyLensFallback!: LensFallbackRecord | null;

  /** The original's followers that could not go with it when Immich last moved it, and why. */
  @Column({ type: 'jsonb', nullable: true })
  followFailure!: FollowFailure | null;

  /** The editor session that last had the original open. Its heartbeat keeps every original it opened present. */
  @Column({ type: 'uuid', nullable: true })
  editorSession!: string | null;

  /** When that editor session was last heard from. */
  @Column({ type: 'timestamp with time zone', nullable: true })
  editorSeenAt!: Timestamp | null;
}
