import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "fotufilm_original" ADD "lastSavedAt" timestamp with time zone;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "copySavedAt" timestamp with time zone;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "copyFailure" jsonb;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "editorSession" uuid;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "editorSeenAt" timestamp with time zone;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "copyAttempts" integer NOT NULL DEFAULT 0;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "copyProfileFallback" jsonb;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "followFailure" jsonb;`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "followFailure";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "copyProfileFallback";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "copyAttempts";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "editorSeenAt";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "editorSession";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "copyFailure";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "copySavedAt";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "lastSavedAt";`.execute(db);
}
