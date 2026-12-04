import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`CREATE TABLE "fotufilm_edit" (
  "assetId" uuid NOT NULL,
  "editId" text NOT NULL,
  "edit" jsonb NOT NULL,
  "sequence" integer NOT NULL,
  "isCurrent" boolean NOT NULL DEFAULT false,
  "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
  "updatedAt" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fotufilm_edit_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "fotufilm_edit_pkey" PRIMARY KEY ("assetId", "editId")
);`.execute(db);
  await sql`CREATE INDEX "fotufilm_edit_assetId_idx" ON "fotufilm_edit" ("assetId");`.execute(db);
  await sql`CREATE TABLE "fotufilm_original" (
  "assetId" uuid NOT NULL,
  "unreadableReason" text,
  "sidecarModifiedAt" timestamp with time zone,
  CONSTRAINT "fotufilm_original_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "fotufilm_original_pkey" PRIMARY KEY ("assetId")
);`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE "fotufilm_edit";`.execute(db);
  await sql`DROP TABLE "fotufilm_original";`.execute(db);
}
