import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`CREATE TABLE "fotufilm_sync" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "ownerId" uuid NOT NULL,
  "sourceId" uuid NOT NULL,
  "parts" jsonb NOT NULL,
  "sourceEdit" jsonb NOT NULL,
  "status" text NOT NULL,
  "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
  "endedAt" timestamp with time zone,
  CONSTRAINT "fotufilm_sync_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "fotufilm_sync_pkey" PRIMARY KEY ("id")
);`.execute(db);
  await sql`CREATE INDEX "fotufilm_sync_ownerId_idx" ON "fotufilm_sync" ("ownerId");`.execute(db);
  await sql`CREATE TABLE "fotufilm_sync_target" (
  "syncId" uuid NOT NULL,
  "assetId" uuid NOT NULL,
  "position" integer NOT NULL,
  "state" text NOT NULL,
  "editId" text NOT NULL,
  "before" jsonb,
  "error" text,
  CONSTRAINT "fotufilm_sync_target_syncId_fkey" FOREIGN KEY ("syncId") REFERENCES "fotufilm_sync" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "fotufilm_sync_target_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "fotufilm_sync_target_pkey" PRIMARY KEY ("syncId", "assetId")
);`.execute(db);
  await sql`CREATE INDEX "fotufilm_sync_target_syncId_idx" ON "fotufilm_sync_target" ("syncId");`.execute(db);
  await sql`CREATE INDEX "fotufilm_sync_target_assetId_idx" ON "fotufilm_sync_target" ("assetId");`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE "fotufilm_sync_target";`.execute(db);
  await sql`DROP TABLE "fotufilm_sync";`.execute(db);
}
