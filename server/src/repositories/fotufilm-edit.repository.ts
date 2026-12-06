import { completeEdit, type Edit } from '@immich/edit-model';
import { Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { DB } from 'src/schema/index.js';
import type { LightroomSeen, ProfileFallbackRecord, RenderFailure } from 'src/schema/tables/fotufilm-original.table.js';

export type CachedEdits = { edits: Edit[]; currentId: string | null };
export type OriginalState = { unreadableReason: string | null; sidecarModifiedAt: Date | null };
export type OriginalStateRead = OriginalState & {
  renderFailure: RenderFailure | null;
  lightroomSeen: LightroomSeen;
  profileFallback: ProfileFallbackRecord | null;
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
      .select(['unreadableReason', 'sidecarModifiedAt', 'renderFailure', 'lightroomSeen', 'profileFallback'])
      .where('assetId', '=', assetId)
      .executeTakeFirst();
    return (
      row && {
        unreadableReason: row.unreadableReason,
        sidecarModifiedAt: row.sidecarModifiedAt as Date | null,
        renderFailure: row.renderFailure,
        lightroomSeen: row.lightroomSeen ?? {},
        profileFallback: row.profileFallback,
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

  async setState(assetId: string, state: OriginalState): Promise<void> {
    await this.db
      .insertInto('fotufilm_original')
      .values({ assetId, ...state })
      .onConflict((oc) => oc.column('assetId').doUpdateSet(state))
      .execute();
  }
}
