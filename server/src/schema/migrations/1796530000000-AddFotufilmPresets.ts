import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`CREATE TABLE "fotufilm_preset" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "ownerId" uuid NOT NULL,
  "name" text NOT NULL,
  "nameTyped" boolean NOT NULL DEFAULT false,
  "description" text NOT NULL,
  "isDefault" boolean NOT NULL DEFAULT false,
  "parts" jsonb NOT NULL,
  "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
  "updatedAt" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fotufilm_preset_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "fotufilm_preset_pkey" PRIMARY KEY ("id")
);`.execute(db);
  await sql`CREATE INDEX "fotufilm_preset_ownerId_idx" ON "fotufilm_preset" ("ownerId");`.execute(db);
  await sql`CREATE UNIQUE INDEX "fotufilm_preset_one_default_idx" ON "fotufilm_preset" ("ownerId") WHERE ("isDefault" = true);`.execute(
    db,
  );
  await sql`INSERT INTO "migration_overrides" ("name", "value") VALUES ('index_fotufilm_preset_one_default_idx', '{"type":"index","name":"fotufilm_preset_one_default_idx","sql":"CREATE UNIQUE INDEX \\"fotufilm_preset_one_default_idx\\" ON \\"fotufilm_preset\\" (\\"ownerId\\") WHERE (\\"isDefault\\" = true);"}'::jsonb);`.execute(
    db,
  );
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE "fotufilm_preset";`.execute(db);
  await sql`DELETE FROM "migration_overrides" WHERE "name" = 'index_fotufilm_preset_one_default_idx';`.execute(db);
}
