import { completeEdit, type Edit } from '@immich/edit-model';
import { Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { AssetType } from 'src/enum.js';
import { DB } from 'src/schema/index.js';
import type {
  FollowFailure,
  LensFallbackRecord,
  LightroomSeen,
  ProfileFallbackRecord,
  RenderFailure,
} from 'src/schema/tables/fotufilm-original.table.js';

export type CachedEdits = { edits: Edit[]; currentId: string | null };

/** The first key of the sidecar locks ('FF'). Immich's own advisory locks take one key, so never meet these. */
const SIDECAR_LOCK = 0x46_46;
export type OriginalState = { unreadableReason: string | null; sidecarModifiedAt: Date | null };
export type OriginalStateRead = OriginalState & {
  renderFailure: RenderFailure | null;
  lightroomSeen: LightroomSeen;
  profileFallback: ProfileFallbackRecord | null;
  lensFallback: LensFallbackRecord | null;
  lastSavedAt: Date | null;
  copySavedAt: Date | null;
  copyFailure: RenderFailure | null;
  copyProfileFallback: ProfileFallbackRecord | null;
  copyLensFallback: LensFallbackRecord | null;
  followFailure: FollowFailure | null;
};

/** Immich fork: the edit cache (ADR 0002). Only the fork's services write to it. */
@Injectable()
export class FotufilmEditRepository {
  constructor(@InjectKysely() private db: Kysely<DB>) {}

  async getEdits(assetId: string): Promise<CachedEdits> {
    const rows = await this.db
      .selectFrom('fotufilm_edit')
      .select(['edit', 'isCurrent'])
      .where('assetId', '=', assetId)
      .orderBy('sequence', 'asc')
      .execute();
    // A row may be from a build with fewer parts: what it lacks reads as its default, as from a sidecar.
    return {
      edits: rows.map((row) => completeEdit(row.edit)),
      currentId: rows.find((row) => row.isCurrent)?.edit.id ?? null,
    };
  }

  async hasCurrent(assetId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('fotufilm_edit')
      .select('assetId')
      .where('assetId', '=', assetId)
      .where('isCurrent', '=', true)
      .executeTakeFirst();
    return row !== undefined;
  }

  async getCurrent(assetId: string): Promise<Edit | undefined> {
    const row = await this.db
      .selectFrom('fotufilm_edit')
      .select('edit')
      .where('assetId', '=', assetId)
      .where('isCurrent', '=', true)
      .executeTakeFirst();
    return row ? completeEdit(row.edit) : undefined;
  }

  /** Replaces an original's cached edits with what its sidecar holds, in its order. */
  async replaceAll(assetId: string, { edits, currentId }: CachedEdits): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const ids = edits.map((edit) => edit.id);
      let remove = trx.deleteFrom('fotufilm_edit').where('assetId', '=', assetId);
      if (ids.length > 0) {
        remove = remove.where('editId', 'not in', ids);
      }
      await remove.execute();
      if (edits.length === 0) {
        return;
      }
      await trx
        .insertInto('fotufilm_edit')
        .values(
          edits.map((edit, sequence) => ({
            assetId,
            editId: edit.id,
            edit,
            sequence,
            isCurrent: edit.id === currentId,
          })),
        )
        .onConflict((oc) =>
          oc.columns(['assetId', 'editId']).doUpdateSet((eb) => ({
            edit: eb.ref('excluded.edit'),
            sequence: eb.ref('excluded.sequence'),
            isCurrent: eb.ref('excluded.isCurrent'),
            updatedAt: sql`now()`,
          })),
        )
        .execute();
    });
  }

  async getState(assetId: string): Promise<OriginalStateRead | undefined> {
    const row = await this.db
      .selectFrom('fotufilm_original')
      .select([
        'unreadableReason',
        'sidecarModifiedAt',
        'renderFailure',
        'lightroomSeen',
        'profileFallback',
        'lensFallback',
        'lastSavedAt',
        'copySavedAt',
        'copyFailure',
        'copyProfileFallback',
        'copyLensFallback',
        'followFailure',
      ])
      .where('assetId', '=', assetId)
      .executeTakeFirst();
    return (
      row && {
        unreadableReason: row.unreadableReason,
        sidecarModifiedAt: row.sidecarModifiedAt as Date | null,
        renderFailure: row.renderFailure,
        lightroomSeen: row.lightroomSeen ?? {},
        profileFallback: row.profileFallback,
        lensFallback: row.lensFallback,
        lastSavedAt: row.lastSavedAt as Date | null,
        copySavedAt: row.copySavedAt as Date | null,
        copyFailure: row.copyFailure,
        copyProfileFallback: row.copyProfileFallback,
        copyLensFallback: row.copyLensFallback,
        followFailure: row.followFailure,
      }
    );
  }

  /** Records why the current edit's render failed, or clears it (null). */
  async setRenderFailure(assetId: string, renderFailure: RenderFailure | null): Promise<void> {
    await this.db
      .insertInto('fotufilm_original')
      .values({ assetId, renderFailure })
      .onConflict((oc) => oc.column('assetId').doUpdateSet({ renderFailure }))
      .execute();
  }

  /** Records the camera profile the last render fell back from, or clears it (null). */
  async setProfileFallback(assetId: string, profileFallback: ProfileFallbackRecord | null): Promise<void> {
    if (profileFallback === null) {
      // Clearing never creates a row for an original the fork knows nothing else about.
      await this.db.updateTable('fotufilm_original').set({ profileFallback }).where('assetId', '=', assetId).execute();
      return;
    }
    await this.db
      .insertInto('fotufilm_original')
      .values({ assetId, profileFallback })
      .onConflict((oc) => oc.column('assetId').doUpdateSet({ profileFallback }))
      .execute();
  }

  /**
  Runs `task` holding this original's sidecar lock: one reader-and-writer of a sidecar at a time
  across every process on the database (the API's editor saves, the worker's sync saves). The lock
  is the session's, on a connection of its own, and goes with it if the process dies.
  */
  withSidecarLock<T>(assetId: string, task: () => Promise<T>): Promise<T> {
    return this.db.connection().execute(async (connection) => {
      await sql`select pg_advisory_lock(${SIDECAR_LOCK}::integer, hashtext(${assetId}))`.execute(connection);
      try {
        return await task();
      } finally {
        await sql`select pg_advisory_unlock(${SIDECAR_LOCK}::integer, hashtext(${assetId}))`.execute(connection);
      }
    });
  }

  /** Records the lens correction the last render fell back from, or clears it (null). */
  async setLensFallback(assetId: string, lensFallback: LensFallbackRecord | null): Promise<void> {
    if (lensFallback === null) {
      // Clearing never creates a row for an original the fork knows nothing else about.
      await this.db.updateTable('fotufilm_original').set({ lensFallback }).where('assetId', '=', assetId).execute();
      return;
    }
    await this.db
      .insertInto('fotufilm_original')
      .values({ assetId, lensFallback })
      .onConflict((oc) => oc.column('assetId').doUpdateSet({ lensFallback }))
      .execute();
  }

  /** Remembers the Lightroom digests seen, merged over those already remembered. */
  async setLightroomSeen(assetId: string, seen: LightroomSeen): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('fotufilm_original')
        .select('lightroomSeen')
        .where('assetId', '=', assetId)
        .forUpdate()
        .executeTakeFirst();
      const lightroomSeen = { ...row?.lightroomSeen, ...seen };
      await trx
        .insertInto('fotufilm_original')
        .values({ assetId, lightroomSeen })
        .onConflict((oc) => oc.column('assetId').doUpdateSet({ lightroomSeen }))
        .execute();
    });
  }

  /**
  Records a save of the original's edit, by the editor or by sync. With `copyDone`, nothing is left to
  write for it: a revert, whose copy is already deleted.
  */
  async markSaved(assetId: string, at: Date, { copyDone = false } = {}): Promise<void> {
    const values = copyDone
      ? { lastSavedAt: at, copySavedAt: at, copyFailure: null, copyAttempts: 0 }
      : { lastSavedAt: at, copyFailure: null, copyAttempts: 0 };
    await this.db
      .insertInto('fotufilm_original')
      .values({ assetId, ...values })
      .onConflict((oc) => oc.column('assetId').doUpdateSet(values))
      .execute();
  }

  /**
  Records the rendered copy written (no `failure`) or given up on, for the save it was written for. A
  save made since keeps its copy due.
  */
  async markCopy(
    assetId: string,
    savedAt: Date | null,
    failure: RenderFailure | null,
    {
      profileFallback = null,
      lensFallback = null,
    }: { profileFallback?: ProfileFallbackRecord | null; lensFallback?: LensFallbackRecord | null } = {},
  ): Promise<void> {
    const values = {
      copySavedAt: savedAt,
      copyFailure: failure,
      copyAttempts: 0,
      copyProfileFallback: profileFallback,
      copyLensFallback: lensFallback,
    };
    await this.db
      .insertInto('fotufilm_original')
      .values({ assetId, ...values })
      .onConflict((oc) => oc.column('assetId').doUpdateSet(values))
      .execute();
  }

  /** Records why a hand-started copy failed, leaving any save's copy still due. */
  async setCopyFailure(assetId: string, failure: RenderFailure): Promise<void> {
    await this.db
      .insertInto('fotufilm_original')
      .values({ assetId, copyFailure: failure })
      .onConflict((oc) => oc.column('assetId').doUpdateSet({ copyFailure: failure }))
      .execute();
  }

  /** Counts one more attempt at the copy of the last save, and returns how many there have been. */
  async countCopyAttempt(assetId: string): Promise<number> {
    const row = await this.db
      .insertInto('fotufilm_original')
      .values({ assetId, copyAttempts: 1 })
      .onConflict((oc) =>
        oc.column('assetId').doUpdateSet({ copyAttempts: sql`"fotufilm_original"."copyAttempts" + 1` }),
      )
      .returning('copyAttempts')
      .executeTakeFirstOrThrow();
    return row.copyAttempts;
  }

  /** Records the followers that could not go with a moved original, or clears it (null). */
  async setFollowFailure(assetId: string, followFailure: FollowFailure | null): Promise<void> {
    await this.db
      .insertInto('fotufilm_original')
      .values({ assetId, followFailure })
      .onConflict((oc) => oc.column('assetId').doUpdateSet({ followFailure }))
      .execute();
  }

  /**
  An editor session has the original open. Every other original it has had open stays present too, so
  moving along the filmstrip does not count as closing the editor.
  */
  async markEditorPresent(assetId: string, session: string, at: Date): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('fotufilm_original')
        .values({ assetId, editorSession: session, editorSeenAt: at })
        .onConflict((oc) => oc.column('assetId').doUpdateSet({ editorSession: session, editorSeenAt: at }))
        .execute();
      await trx
        .updateTable('fotufilm_original')
        .set({ editorSeenAt: at })
        .where('editorSession', '=', session)
        .execute();
    });
  }

  /**
  Originals whose last save has no rendered copy yet and has settled: older than `savedBefore`, or older
  than `idleBefore` with no editor seen since then.
  */
  async getSettled({ idleBefore, savedBefore }: { idleBefore: Date; savedBefore: Date }): Promise<string[]> {
    const rows = await this.db
      .selectFrom('fotufilm_original')
      .select('assetId')
      .where('lastSavedAt', 'is not', null)
      .where((eb) => eb.or([eb('copySavedAt', 'is', null), eb('copySavedAt', '<', eb.ref('lastSavedAt'))]))
      .where((eb) =>
        eb.or([
          eb('lastSavedAt', '<=', savedBefore),
          eb.and([
            eb('lastSavedAt', '<=', idleBefore),
            eb.or([eb('editorSeenAt', 'is', null), eb('editorSeenAt', '<=', idleBefore)]),
          ]),
        ]),
      )
      .execute();
    return rows.map((row) => row.assetId);
  }

  /** A user's images, not trashed, under a folder (at any depth) and taken in a date range, for rendered copies. */
  async getForRenderedCopies({
    userId,
    folder,
    takenAfter,
    takenBefore,
  }: {
    userId: string;
    folder?: string;
    takenAfter?: Date;
    takenBefore?: Date;
  }): Promise<string[]> {
    let query = this.db
      .selectFrom('asset')
      .select('id')
      .where('ownerId', '=', userId)
      .where('type', '=', AssetType.Image)
      .where('deletedAt', 'is', null);
    if (folder !== undefined) {
      const prefix = folder.endsWith('/') ? folder : `${folder}/`;
      query = query.where(sql<boolean>`starts_with("originalPath", ${prefix})`);
    }
    if (takenAfter) {
      query = query.where('fileCreatedAt', '>=', takenAfter);
    }
    if (takenBefore) {
      query = query.where('fileCreatedAt', '<', takenBefore);
    }
    const rows = await query.orderBy('originalPath').execute();
    return rows.map((row) => row.id);
  }

  async setState(assetId: string, state: OriginalState): Promise<void> {
    await this.db
      .insertInto('fotufilm_original')
      .values({ assetId, ...state })
      .onConflict((oc) => oc.column('assetId').doUpdateSet(state))
      .execute();
  }
}
