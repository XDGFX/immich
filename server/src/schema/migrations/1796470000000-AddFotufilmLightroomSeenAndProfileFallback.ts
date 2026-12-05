import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "fotufilm_original" ADD "lightroomSeen" jsonb;`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" ADD "profileFallback" jsonb;`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "profileFallback";`.execute(db);
  await sql`ALTER TABLE "fotufilm_original" DROP COLUMN "lightroomSeen";`.execute(db);
}
