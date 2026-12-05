import { Kysely, sql } from 'kysely';

// Written out rather than imported: a migration must not change when the code does.
const PATTERN = '**/*.edit.jpg';

/** Rendered copies sit beside their originals; no library may import them. */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`UPDATE "library" SET "exclusionPatterns" = array_append("exclusionPatterns", ${PATTERN}) WHERE NOT (${PATTERN} = ANY("exclusionPatterns"));`.execute(
    db,
  );
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`UPDATE "library" SET "exclusionPatterns" = array_remove("exclusionPatterns", ${PATTERN});`.execute(db);
}
