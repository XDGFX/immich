import type { Edit } from '@immich/edit-model';
import { Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { DB } from 'src/schema/index.js';

export type CachedEdits = { edits: Edit[]; currentId: string | null };
export type OriginalState = { unreadableReason: string | null; sidecarModifiedAt: Date | null };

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
    return { edits: rows.map((row) => row.edit), currentId: rows.find((row) => row.isCurrent)?.edit.id ?? null };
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
    return row?.edit;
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

  async getState(assetId: string): Promise<OriginalState | undefined> {
    const row = await this.db
      .selectFrom('fotufilm_original')
      .select(['unreadableReason', 'sidecarModifiedAt'])
      .where('assetId', '=', assetId)
      .executeTakeFirst();
    return row && { unreadableReason: row.unreadableReason, sidecarModifiedAt: row.sidecarModifiedAt as Date | null };
  }

  async setState(assetId: string, state: OriginalState): Promise<void> {
    await this.db
      .insertInto('fotufilm_original')
      .values({ assetId, ...state })
      .onConflict((oc) => oc.column('assetId').doUpdateSet(state))
      .execute();
  }
}
