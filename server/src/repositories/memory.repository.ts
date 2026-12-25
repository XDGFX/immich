import { Injectable } from '@nestjs/common';
import {
  sql,
  type ExpressionBuilder,
  type Insertable,
  type Kysely,
  type NotNull,
  type OrderByDirection,
  type Updateable,
} from 'kysely';
import { jsonArrayFrom } from 'kysely/helpers/postgres';
import { DateTime } from 'luxon';
import { InjectKysely } from 'nestjs-kysely';
import { Chunked, ChunkedArray, ChunkedSet, DummyValue, GenerateSql } from 'src/decorators.js';
import { MemorySearchDto } from 'src/dtos/memory.dto.js';
import {
  AlbumUserRole,
  AssetFileType,
  AssetMetadataKey,
  AssetOrderWithRandom,
  AssetType,
  AssetVisibility,
  MemoryType,
} from 'src/enum.js';
import { type YearMonthDay } from 'src/repositories/asset.repository.js';
import { DB } from 'src/schema/index.js';
import { MemoryTable } from 'src/schema/tables/memory.table.js';
import type { IBulkAsset } from 'src/types.js';
import { anyUuid } from 'src/utils/database.js';
import { asLocalTime } from 'src/utils/date.js';

const asMakeDate = (eb: ExpressionBuilder<DB, 'asset'>, { year, month, day }: YearMonthDay) =>
  eb.fn('make_date', [sql`${year}::int`, sql`${month}::int`, sql`${day}::int`]);

const distanceToNearest = (texts: string[]) =>
  sql`least(${sql.join(texts.map((text) => sql`smart_search.embedding <=> ${text}`))})`;

const timelinePhotos = (eb: ExpressionBuilder<DB, 'memory'>) =>
  eb
    .selectFrom('memory_asset')
    .innerJoin('asset', 'asset.id', 'memory_asset.assetId')
    .whereRef('memory_asset.memoriesId', '=', 'memory.id')
    .where('asset.visibility', '=', AssetVisibility.Timeline)
    .where('asset.deletedAt', 'is', null);

export type ThemeSearch = {
  embedding: string;
  confusers: string[];
  /** cosine similarity by which the theme must beat every confuser */
  margin: number;
  /** how many of the closest photos to consider */
  limit: number;
};

@Injectable()
export class MemoryRepository implements IBulkAsset {
  constructor(@InjectKysely() private db: Kysely<DB>) {}

  async cleanup() {
    await this.db
      .deleteFrom('memory_asset')
      .using('asset')
      .whereRef('memory_asset.assetId', '=', 'asset.id')
      .where('asset.visibility', '!=', AssetVisibility.Timeline)
      .execute();

    return this.db
      .deleteFrom('memory')
      .where('createdAt', '<', DateTime.now().minus({ days: 30 }).toJSDate())
      .where('isSaved', '=', false)
      .execute();
  }

  searchBuilder(ownerId: string, dto: MemorySearchDto) {
    return this.db
      .selectFrom('memory')
      .$if(dto.isSaved !== undefined, (qb) => qb.where('isSaved', '=', dto.isSaved!))
      .$if(dto.type !== undefined, (qb) => qb.where('type', '=', dto.type!))
      .$if(dto.for !== undefined, (qb) =>
        qb
          .where((where) => where.or([where('showAt', 'is', null), where('showAt', '<=', dto.for!)]))
          .where((where) => where.or([where('hideAt', 'is', null), where('hideAt', '>=', dto.for!)])),
      )
      .$if(dto.isUpcoming !== undefined, (qb) => {
        const now = asLocalTime(DateTime.now());
        return dto.isUpcoming
          ? qb.where('showAt', '>', now)
          : qb.where((where) => where.or([where('showAt', 'is', null), where('showAt', '<=', now)]));
      })
      .where('deletedAt', dto.isTrashed ? 'is not' : 'is', null)
      .where('ownerId', '=', ownerId);
  }

  @GenerateSql(
    { params: [DummyValue.UUID, {}] },
    { name: 'date filter', params: [DummyValue.UUID, { for: DummyValue.DATE }] },
  )
  statistics(ownerId: string, dto: MemorySearchDto) {
    return this.searchBuilder(ownerId, dto)
      .select((qb) => qb.fn.countAll<number>().as('total'))
      .executeTakeFirstOrThrow();
  }

  @GenerateSql(
    { params: [DummyValue.UUID, {}] },
    { name: 'date filter', params: [DummyValue.UUID, { for: DummyValue.DATE }] },
    { name: 'upcoming filter', params: [DummyValue.UUID, { isUpcoming: true }] },
    { name: 'not upcoming filter', params: [DummyValue.UUID, { isUpcoming: false }] },
  )
  search(ownerId: string, dto: MemorySearchDto) {
    return this.searchBuilder(ownerId, dto)
      .select((eb) =>
        jsonArrayFrom(
          eb
            .selectFrom('asset')
            .selectAll('asset')
            .innerJoin('memory_asset', 'asset.id', 'memory_asset.assetId')
            .whereRef('memory_asset.memoriesId', '=', 'memory.id')
            .where('asset.visibility', '=', sql.lit(AssetVisibility.Timeline))
            .where('asset.deletedAt', 'is', null)
            .where((eb) =>
              eb.not(
                eb.exists(
                  eb
                    .selectFrom('asset_face')
                    .innerJoin('person', (join) =>
                      join
                        .onRef('person.personGroupId', '=', 'asset_face.personGroupId')
                        .onRef('person.ownerId', '=', 'asset.ownerId'),
                    )
                    .select((eb) => eb.lit(1).as('one'))
                    .whereRef('asset_face.assetId', '=', 'asset.id')
                    .where('person.isHidden', '=', true),
                ),
              ),
            )
            .orderBy('asset.fileCreatedAt', 'asc'),
        ).as('assets'),
      )
      .selectAll('memory')
      .$call((qb) => {
        if (dto.order === AssetOrderWithRandom.Random) {
          return qb.orderBy(sql`RANDOM()`);
        }

        const direction = (dto.order?.toLowerCase() || 'desc') as OrderByDirection;
        return qb
          .orderBy('showAt', (ob) => (direction === 'asc' ? ob.asc() : ob.desc()).nullsLast())
          .orderBy('memoryAt', direction);
      })
      .$if(dto.id !== undefined, (qb) => qb.where('id', '=', dto.id!))
      .$if(dto.size !== undefined, (qb) => qb.limit(dto.size!))
      .$if(dto.page !== undefined && dto.size !== undefined, (qb) => qb.offset((dto.page! - 1) * dto.size!))
      .execute();
  }

  /** Every timeline asset that could go on a card, with what is needed to judge it. */
  @GenerateSql({ params: [DummyValue.UUID] })
  getLibraryAssets(ownerId: string) {
    return this.db
      .selectFrom('asset')
      .leftJoin('asset_exif', 'asset_exif.assetId', 'asset.id')
      .leftJoin('stack', 'stack.id', 'asset.stackId')
      .leftJoin('asset_metadata', (join) =>
        join
          .onRef('asset_metadata.assetId', '=', 'asset.id')
          .on('asset_metadata.key', '=', sql.lit(AssetMetadataKey.Software)),
      )
      .select(sql<string | null>`"asset_metadata"."value"->>'name'`.as('software'))
      .select([
        'asset.id',
        'asset.type',
        'asset.localDateTime',
        'asset.createdAt',
        'asset.originalFileName',
        'asset.isFavorite',
        'asset.duplicateId',
        'asset.stackId',
        'asset.thumbhash',
        'stack.primaryAssetId',
        'asset_exif.make',
        'asset_exif.model',
        'asset_exif.rating',
        'asset_exif.exposureTime',
        'asset_exif.latitude',
        'asset_exif.longitude',
        'asset_exif.city',
        'asset_exif.state',
        'asset_exif.country',
      ])
      .where('asset.ownerId', '=', ownerId)
      .where('asset.visibility', '=', AssetVisibility.Timeline)
      .where('asset.deletedAt', 'is', null)
      .where((eb) =>
        eb.exists((qb) =>
          qb
            .selectFrom('asset_file')
            .whereRef('asset_file.assetId', '=', 'asset.id')
            .where('asset_file.type', '=', AssetFileType.Preview),
        ),
      )
      .orderBy('asset.localDateTime')
      .orderBy('asset.id')
      .execute();
  }

  /** Named or hidden people in the owner's photos, and how much of the picture each face fills. */
  @GenerateSql({ params: [DummyValue.UUID] })
  getLibraryPeople(ownerId: string) {
    return this.db
      .selectFrom('asset_face')
      .innerJoin('asset', 'asset.id', 'asset_face.assetId')
      .innerJoin('person', (join) =>
        join
          .onRef('person.personGroupId', '=', 'asset_face.personGroupId')
          .onRef('person.ownerId', '=', 'asset.ownerId'),
      )
      .select(['asset_face.assetId', 'person.personGroupId', 'person.name', 'person.isHidden'])
      .select(
        sql<number>`coalesce(
          ("boundingBoxX2" - "boundingBoxX1")::float8 * ("boundingBoxY2" - "boundingBoxY1")
            / nullif("imageWidth"::float8 * "imageHeight", 0),
          0
        )`.as('faceArea'),
      )
      .where('asset.ownerId', '=', ownerId)
      .where('asset.visibility', '=', AssetVisibility.Timeline)
      .where('asset.deletedAt', 'is', null)
      .where('asset_face.deletedAt', 'is', null)
      .where('asset_face.isVisible', 'is', true)
      .where((eb) => eb.or([eb('person.name', '!=', ''), eb('person.isHidden', '=', true)]))
      .execute();
  }

  /** The user's own albums, with the timeline assets in each that are theirs. */
  @GenerateSql({ params: [DummyValue.UUID] })
  getLibraryAlbums(ownerId: string) {
    return this.db
      .selectFrom('album')
      .innerJoin('album_user', 'album_user.albumId', 'album.id')
      .innerJoin('album_asset', 'album_asset.albumId', 'album.id')
      .innerJoin('asset', 'asset.id', 'album_asset.assetId')
      .select(['album.id', 'album.albumName'])
      .select((eb) => eb.fn.agg<string[]>('array_agg', ['asset.id']).as('assetIds'))
      .where('album_user.userId', '=', ownerId)
      .where('album_user.role', '=', sql.lit(AlbumUserRole.Owner))
      .where('album.deletedAt', 'is', null)
      .where('asset.ownerId', '=', ownerId)
      .where('asset.visibility', '=', AssetVisibility.Timeline)
      .where('asset.deletedAt', 'is', null)
      .groupBy('album.id')
      .orderBy('album.id')
      .execute();
  }

  /**
  Every photo of a hidden person, wherever it is now, by the face matched to them. For anyone in enough photos, a face
  without a named person is theirs too when it is close to the middle of their faces.
  */
  @GenerateSql({ params: [DummyValue.UUID, { minPhotos: 10, maxDistance: 0.65 }] })
  getHiddenSightings(ownerId: string, { minPhotos, maxDistance }: { minPhotos: number; maxDistance: number }) {
    return this.db
      .with('hidden', (db) =>
        db
          .selectFrom('person')
          .innerJoin('asset_face', 'asset_face.personGroupId', 'person.personGroupId')
          .innerJoin('asset', (join) =>
            join.onRef('asset.id', '=', 'asset_face.assetId').onRef('asset.ownerId', '=', 'person.ownerId'),
          )
          .leftJoin('face_search', 'face_search.faceId', 'asset_face.id')
          .select('person.personGroupId')
          .select(
            sql<
              string | null
            >`case when count(distinct asset.id) >= ${minPhotos} then avg(face_search.embedding) end`.as('centre'),
          )
          .where('person.ownerId', '=', ownerId)
          .where('person.isHidden', '=', true)
          .where('asset_face.deletedAt', 'is', null)
          .where('asset_face.isVisible', 'is', true)
          .groupBy('person.personGroupId'),
      )
      .selectFrom('asset')
      .innerJoin('asset_face', 'asset_face.assetId', 'asset.id')
      .leftJoin('asset_exif', 'asset_exif.assetId', 'asset.id')
      .leftJoin('person', (join) =>
        join
          .onRef('person.personGroupId', '=', 'asset_face.personGroupId')
          .onRef('person.ownerId', '=', 'asset.ownerId'),
      )
      .leftJoin('face_search', 'face_search.faceId', 'asset_face.id')
      .innerJoin('hidden', (join) =>
        join.on((eb) =>
          eb.or([
            eb('hidden.personGroupId', '=', eb.ref('asset_face.personGroupId')),
            eb.and([
              eb(eb.fn.coalesce('person.name', sql.lit('')), '=', ''),
              eb(sql<number>`face_search.embedding <=> hidden.centre`, '<', maxDistance),
            ]),
          ]),
        ),
      )
      .select(['asset.id as assetId', 'hidden.personGroupId', 'asset.localDateTime', 'asset.type', 'asset_exif.make'])
      .distinct()
      .where('asset.ownerId', '=', ownerId)
      .where('asset_face.deletedAt', 'is', null)
      .where('asset_face.isVisible', 'is', true)
      .execute();
  }

  /** The owner's photos in which any face was found. */
  @GenerateSql({ params: [DummyValue.UUID] })
  getWithFaces(ownerId: string) {
    return this.db
      .selectFrom('asset_face')
      .innerJoin('asset', 'asset.id', 'asset_face.assetId')
      .select('asset_face.assetId')
      .distinct()
      .where('asset.ownerId', '=', ownerId)
      .where('asset_face.deletedAt', 'is', null)
      .where('asset_face.isVisible', 'is', true)
      .execute();
  }

  /** Those of the assets that are closer to one set of texts than to another, by the margin, or have no embedding yet. */
  @GenerateSql({
    params: [[DummyValue.UUID], { to: [DummyValue.VECTOR], than: [DummyValue.VECTOR], margin: 0.01 }],
  })
  getCloserTo(assetIds: string[], { to, than, margin }: { to: string[]; than: string[]; margin: number }) {
    return this.db
      .selectFrom('asset')
      .leftJoin('smart_search', 'smart_search.assetId', 'asset.id')
      .select('asset.id')
      .where('asset.id', '=', anyUuid(assetIds))
      .where((eb) =>
        eb.or([
          eb('smart_search.assetId', 'is', null),
          sql<boolean>`${distanceToNearest(than)} - ${distanceToNearest(to)} >= ${margin}`,
        ]),
      )
      .execute();
  }

  /** The owner's unsaved cards, with the photos on each. */
  @GenerateSql({ params: [DummyValue.UUID] })
  getUnsaved(ownerId: string) {
    return this.db
      .selectFrom('memory')
      .innerJoin('memory_asset', 'memory_asset.memoriesId', 'memory.id')
      .select(['memory.id', 'memory.data'])
      .select((eb) => eb.fn.agg<string[]>('array_agg', ['memory_asset.assetId']).as('assetIds'))
      .where('memory.ownerId', '=', ownerId)
      .where('memory.type', '=', sql.lit(MemoryType.Collection))
      .where('memory.isSaved', '=', false)
      .groupBy('memory.id')
      .execute();
  }

  /** The owner's unsaved cards with a title that names a person. */
  @GenerateSql({ params: [DummyValue.UUID, DummyValue.UUID] })
  getNaming(ownerId: string, personGroupId: string) {
    return this.db
      .selectFrom('memory')
      .select(['id', 'data'])
      .where('ownerId', '=', ownerId)
      .where('type', '=', sql.lit(MemoryType.Collection))
      .where('isSaved', '=', false)
      .where(sql<string>`data ->> 'personId'`, '=', personGroupId)
      .execute();
  }

  /** Deletes those of the memories that have no photo left to show. */
  @GenerateSql({ params: [[DummyValue.UUID]] })
  deleteEmpty(ids: string[]) {
    return this.db
      .deleteFrom('memory')
      .where('memory.id', '=', anyUuid(ids))
      .where('memory.isSaved', '=', false)
      .where((eb) => eb.not(eb.exists(timelinePhotos(eb))))
      .returning('memory.id')
      .execute();
  }

  /** Each memory on show on or after a day, given as midnight UTC, with its assets. */
  @GenerateSql({ params: [DummyValue.UUID, DummyValue.DATE] })
  getActive(ownerId: string, day: Date) {
    return this.db
      .selectFrom('memory')
      .innerJoin('memory_asset', 'memory_asset.memoriesId', 'memory.id')
      .select(['memory.id', 'memory.data', 'memory.isSaved', 'memory.showAt', 'memory.hideAt'])
      .select((eb) => eb.fn.agg<string[]>('array_agg', ['memory_asset.assetId']).as('assetIds'))
      .where('memory.ownerId', '=', ownerId)
      .where('memory.deletedAt', 'is', null)
      .where('memory.showAt', 'is not', null)
      .where('memory.hideAt', '>=', day)
      .groupBy('memory.id')
      .$narrowType<{ showAt: NotNull; hideAt: NotNull }>()
      .execute();
  }

  @GenerateSql({ params: [[DummyValue.UUID]] })
  deleteUnsaved(ids: string[]) {
    return this.db
      .deleteFrom('memory')
      .where('id', '=', anyUuid(ids))
      .where('isSaved', '=', false)
      .returning('id')
      .execute();
  }

  @GenerateSql({ params: [[DummyValue.UUID]] })
  @ChunkedArray()
  getEmbeddings(assetIds: string[]) {
    return this.db
      .selectFrom('smart_search')
      .select(['assetId', 'embedding'])
      .where('assetId', '=', anyUuid(assetIds))
      .execute();
  }

  /**
  Of the owner's photos closest to a theme, those that are closer to it than to every confuser, by the margin.
  The distances are worked out in full, as the vector index can miss photos of an owner with a small share of them.
  */
  @GenerateSql({
    params: [
      DummyValue.UUID,
      { embedding: DummyValue.VECTOR, confusers: [DummyValue.VECTOR, DummyValue.VECTOR], margin: 0.01, limit: 200 },
    ],
  })
  getThemeMatches(ownerId: string, { embedding, confusers, margin, limit }: ThemeSearch) {
    const toConfusers = confusers.map((confuser) => sql`smart_search.embedding <=> ${confuser}`);
    return this.db
      .with(
        (cte) => cte('distances').materialized(),
        (qb) =>
          qb
            .selectFrom('asset')
            .innerJoin('smart_search', 'smart_search.assetId', 'asset.id')
            .select(['asset.id', sql<number>`smart_search.embedding <=> ${embedding}`.as('distance')])
            .where('asset.ownerId', '=', ownerId)
            .where('asset.type', '=', AssetType.Image)
            .where('asset.visibility', '=', AssetVisibility.Timeline)
            .where('asset.deletedAt', 'is', null),
      )
      .with('nearest', (qb) => qb.selectFrom('distances').selectAll().orderBy('distance').limit(limit))
      .selectFrom('nearest')
      .innerJoin('smart_search', 'smart_search.assetId', 'nearest.id')
      .select('smart_search.assetId')
      .where(sql<boolean>`least(${sql.join(toConfusers)}) - nearest.distance >= ${margin}`)
      .orderBy('nearest.distance')
      .execute();
  }

  private personAssets(ownerId: string, personGroupId: string) {
    return this.db
      .selectFrom('asset')
      .where('asset.ownerId', '=', ownerId)
      .where('asset.visibility', '=', AssetVisibility.Timeline)
      .where('asset.deletedAt', 'is', null)
      .where((eb) =>
        eb.exists((qb) =>
          qb
            .selectFrom('asset_face')
            .whereRef('asset_face.assetId', '=', 'asset.id')
            .where('asset_face.personGroupId', '=', personGroupId)
            .where('asset_face.deletedAt', 'is', null)
            .where('asset_face.isVisible', 'is', true),
        ),
      )
      .where((eb) =>
        eb.exists((qb) =>
          qb
            .selectFrom('asset_file')
            .whereRef('asset_file.assetId', '=', 'asset.id')
            .where('asset_file.type', '=', AssetFileType.Preview),
        ),
      );
  }

  @GenerateSql({
    params: [DummyValue.UUID, DummyValue.UUID, { year: 2000, month: 1, day: 1 }, { year: 2025, month: 1, day: 1 }],
  })
  async getPersonBirthdayYears(
    ownerId: string,
    personGroupId: string,
    birthDate: YearMonthDay,
    until: YearMonthDay,
  ): Promise<number[]> {
    const rows = await this.personAssets(ownerId, personGroupId)
      .where(sql`date_part('month', (asset."localDateTime" at time zone 'UTC')::date)::int`, '=', birthDate.month)
      .where(sql`date_part('day', (asset."localDateTime" at time zone 'UTC')::date)::int`, '=', birthDate.day)
      .where((eb) => eb(sql`(asset."localDateTime" at time zone 'UTC')::date`, '>=', asMakeDate(eb, birthDate)))
      .where((eb) => eb(sql`(asset."localDateTime" at time zone 'UTC')::date`, '<', asMakeDate(eb, until)))
      .select(sql<number>`date_part('year', (asset."localDateTime" at time zone 'UTC')::date)::int`.as('year'))
      .distinct()
      .orderBy(sql`year`, 'desc')
      .execute();

    return rows.map(({ year }) => year);
  }

  @GenerateSql({ params: [DummyValue.UUID, DummyValue.UUID, { year: 2000, month: 1, day: 1 }, 5] })
  getPersonAssetsByDate(ownerId: string, personGroupId: string, date: YearMonthDay, limit: number) {
    return this.personAssets(ownerId, personGroupId)
      .select(['asset.id'])
      .where((eb) => eb(sql`(asset."localDateTime" at time zone 'UTC')::date`, '=', asMakeDate(eb, date)))
      .orderBy('asset.localDateTime', 'desc')
      .limit(limit)
      .execute();
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  get(id: string) {
    return this.getByIdBuilder(id).executeTakeFirst();
  }

  async create(memory: Insertable<MemoryTable>, assetIds: Set<string>) {
    const id = await this.db.transaction().execute(async (tx) => {
      const { id } = await tx.insertInto('memory').values(memory).returning('id').executeTakeFirstOrThrow();

      if (assetIds.size > 0) {
        const values = [...assetIds].map((assetId) => ({ memoriesId: id, assetId }));
        await tx.insertInto('memory_asset').values(values).execute();
      }

      return id;
    });

    return this.getByIdBuilder(id).executeTakeFirstOrThrow();
  }

  @GenerateSql({ params: [DummyValue.UUID, { ownerId: DummyValue.UUID, isSaved: true }] })
  async update(id: string, memory: Updateable<MemoryTable>) {
    await this.db.updateTable('memory').set(memory).where('id', '=', id).execute();
    return this.getByIdBuilder(id).executeTakeFirstOrThrow();
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  async delete(id: string) {
    await this.db.deleteFrom('memory').where('id', '=', id).execute();
  }

  @GenerateSql({ params: [DummyValue.UUID, [DummyValue.UUID]] })
  @ChunkedSet({ paramIndex: 1 })
  async getAssetIds(id: string, assetIds: string[]) {
    if (assetIds.length === 0) {
      return new Set<string>();
    }

    const results = await this.db
      .selectFrom('memory_asset')
      .select(['assetId'])
      .where('memoriesId', '=', id)
      .where('assetId', 'in', assetIds)
      .execute();

    return new Set(results.map(({ assetId }) => assetId));
  }

  @GenerateSql({ params: [DummyValue.UUID, [DummyValue.UUID]] })
  async addAssetIds(id: string, assetIds: string[]) {
    if (assetIds.length === 0) {
      return;
    }

    await this.db
      .insertInto('memory_asset')
      .values(assetIds.map((assetId) => ({ memoriesId: id, assetId })))
      .execute();
  }

  @Chunked({ paramIndex: 1 })
  @GenerateSql({ params: [DummyValue.UUID, [DummyValue.UUID]] })
  async removeAssetIds(id: string, assetIds: string[]) {
    if (assetIds.length === 0) {
      return;
    }

    await this.db.deleteFrom('memory_asset').where('memoriesId', '=', id).where('assetId', 'in', assetIds).execute();
  }

  private getByIdBuilder(id: string) {
    return this.db
      .selectFrom('memory')
      .selectAll('memory')
      .select((eb) =>
        jsonArrayFrom(
          eb
            .selectFrom('asset')
            .selectAll('asset')
            .innerJoin('memory_asset', 'asset.id', 'memory_asset.assetId')
            .whereRef('memory_asset.memoriesId', '=', 'memory.id')
            .orderBy('asset.fileCreatedAt', 'asc')
            .where('asset.visibility', '=', sql.lit(AssetVisibility.Timeline))
            .where('asset.deletedAt', 'is', null),
        ).as('assets'),
      )
      .where('id', '=', id)
      .where('deletedAt', 'is', null);
  }
}
