import type { PresetParts } from '@immich/edit-model';
import { Injectable } from '@nestjs/common';
import { Kysely, Selectable, Transaction } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { DB } from 'src/schema/index.js';
import { FotufilmPresetTable } from 'src/schema/tables/fotufilm-preset.table.js';

export type FotufilmPreset = Selectable<FotufilmPresetTable>;

export type PresetValues = {
  name: string;
  nameTyped: boolean;
  description: string;
  parts: PresetParts;
  isDefault?: boolean;
};

/** Immich fork: presets, always read and written through their owner. */
@Injectable()
export class FotufilmPresetRepository {
  constructor(@InjectKysely() private db: Kysely<DB>) {}

  getAll(ownerId: string): Promise<FotufilmPreset[]> {
    return this.db
      .selectFrom('fotufilm_preset')
      .selectAll()
      .where('ownerId', '=', ownerId)
      .orderBy('createdAt', 'asc')
      .orderBy('id', 'asc')
      .execute();
  }

  get(ownerId: string, id: string): Promise<FotufilmPreset | undefined> {
    return this.db
      .selectFrom('fotufilm_preset')
      .selectAll()
      .where('ownerId', '=', ownerId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  /** The owner's preset names, leaving out one preset's own. */
  async getNames(ownerId: string, exceptId?: string): Promise<string[]> {
    let query = this.db.selectFrom('fotufilm_preset').select('name').where('ownerId', '=', ownerId);
    if (exceptId) {
      query = query.where('id', '!=', exceptId);
    }
    const rows = await query.execute();
    return rows.map((row) => row.name);
  }

  create(ownerId: string, values: PresetValues): Promise<FotufilmPreset> {
    return this.db.transaction().execute(async (tx) => {
      if (values.isDefault) {
        await this.clearDefault(tx, ownerId);
      }
      return tx
        .insertInto('fotufilm_preset')
        .values({ ownerId, ...values })
        .returningAll()
        .executeTakeFirstOrThrow();
    });
  }

  /** Undefined when the owner has no such preset. */
  update(ownerId: string, id: string, values: Partial<PresetValues>): Promise<FotufilmPreset | undefined> {
    return this.db.transaction().execute(async (tx) => {
      if (values.isDefault) {
        await this.clearDefault(tx, ownerId, id);
      }
      return tx
        .updateTable('fotufilm_preset')
        .set({ ...values, updatedAt: new Date() })
        .where('ownerId', '=', ownerId)
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirst();
    });
  }

  /** Whether the owner had such a preset. */
  async delete(ownerId: string, id: string): Promise<boolean> {
    const { numDeletedRows } = await this.db
      .deleteFrom('fotufilm_preset')
      .where('ownerId', '=', ownerId)
      .where('id', '=', id)
      .executeTakeFirst();
    return numDeletedRows > 0n;
  }

  private async clearDefault(tx: Transaction<DB>, ownerId: string, exceptId?: string) {
    let query = tx
      .updateTable('fotufilm_preset')
      .set({ isDefault: false })
      .where('ownerId', '=', ownerId)
      .where('isDefault', '=', true);
    if (exceptId) {
      query = query.where('id', '!=', exceptId);
    }
    await query.execute();
  }
}
