import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "fotufilm_original" ADD "lastSavedAt" timestamp with time zone;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "copySavedAt" timestamp with time zone;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "copyFailure" jsonb;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "editorSession" uuid;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "editorSeenAt" timestamp with time zone;`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "editorSeenAt";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "editorSession";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "copyFailure";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "copySavedAt";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "lastSavedAt";`.execute(db);
}
