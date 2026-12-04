// Migrations of one `ff:Edits` entry from an older format version to the next, keyed by the
// version they upgrade from. Format version is the layout of the sidecar and is independent of the
// process version, which is the engine behaviour an edit renders with (ADR 0002).
//
// Adding a field with a default needs no migration: a missing field reads as its default. Renaming,
// moving or reinterpreting a field does: add `MIGRATIONS[n]` taking an entry at version n to n + 1,
// bump FORMAT_VERSION, and add a fixture of version n to the migration spec.

import type { RdfStruct } from './rdf.js';

export type Migration = (entry: RdfStruct) => RdfStruct;

export const MIGRATIONS: Record<number, Migration> = {};

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationError';
  }
}

/** Brings an entry from `from` up to `to`, one version at a time. */
export const migrate = (entry: RdfStruct, from: number, to: number, migrations = MIGRATIONS): RdfStruct => {
  if (!Number.isInteger(from) || from < 0) {
    throw new MigrationError(`Format version ${from} is not a version`);
  }
  if (from > to) {
    throw new MigrationError(`Format version ${from} is newer than this build's ${to}`);
  }
  let migrated = entry;
  for (let version = from; version < to; version++) {
    const step = migrations[version];
    if (!step) {
      throw new MigrationError(`No migration from format version ${version}`);
    }
    migrated = step(migrated);
  }
  return migrated;
};
