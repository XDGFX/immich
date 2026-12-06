import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "fotufilm_original" ADD "lensFallback" jsonb;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "copyLensFallback" jsonb;`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "copyLensFallback";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "lensFallback";`.execute(db);
}
