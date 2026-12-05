import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "fotufilm_original" ADD "renderFailure" jsonb;`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "renderFailure";`.execute(db);
}
