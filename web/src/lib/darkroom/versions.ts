// Immich fork: an original's versions as the editor's top bar lists them, and the session rule for
// saving. The versions are Camera original, each Lightroom edit (derived from its crs: whenever
// needed, and saved as an edit only when it is first saved), and every saved edit, newest first.
// Picking one loads it; only Save makes it current. Saving again in a session changes the edit that
// session saved; saving after reopening adds one.
import {
  editName,
  flagsToShow,
  importLightroom,
  lightroomEdit,
  newEdit,
  type Chromaticity,
  type CrsSettings,
  type Edit,
  type ImportFlag,
  type LightroomImport,
  type OriginalLens,
} from '@immich/edit-model';

export type LightroomSourceView = {
  source: string;
  kind: 'sidecar' | 'embedded';
  digest: string;
  changed: boolean;
  settings: CrsSettings;
};

export type VersionEntry =
  | { kind: 'original'; key: 'original' }
  | { kind: 'lightroom'; key: string; source: string; changed: boolean; imported: LightroomImport }
  | { kind: 'saved'; key: string; edit: Edit; current: boolean };

export type VersionsInput = { edits: Edit[]; currentId: string | null; lightroom: LightroomSourceView[] };

/** Camera original, the Lightroom edits in the server's order, then the saved edits newest first. */
export const versionEntries = (
  { edits, currentId, lightroom }: VersionsInput,
  context: { raw: boolean; asShotWhite: Chromaticity | null; lens?: OriginalLens | null },
): VersionEntry[] => [
  { kind: 'original', key: 'original' },
  ...lightroom.map(({ source, changed, settings }): VersionEntry => ({
    kind: 'lightroom',
    key: `lightroom:${source}`,
    source,
    changed,
    imported: importLightroom(settings, context),
  })),
  ...[...edits]
    .reverse()
    .map((edit): VersionEntry => ({ kind: 'saved', key: `saved:${edit.id}`, edit, current: edit.id === currentId })),
];

/** What the editor opens on: the current edit, else the first Lightroom edit, else Camera original. */
export const openingEntry = (entries: VersionEntry[]) =>
  entries.find((entry) => entry.kind === 'saved' && entry.current) ??
  entries.find((entry) => entry.kind === 'lightroom') ??
  entries[0];

const sameParts = (a: Edit, b: Edit) => JSON.stringify(a.parts) === JSON.stringify(b.parts);

/**
The edit the darkroom loads for an entry. A saved edit keeps its own id, so the preview's grain is
the one its render has. Camera original and a Lightroom edit take `newId`, a fresh id for this load:
saving them always adds an edit.
*/
export const editForEntry = (
  entry: VersionEntry,
  { newId, processVersion }: { newId: string; processVersion: number },
): Edit => {
  switch (entry.kind) {
    case 'original': {
      return { ...newEdit({ id: newId, name: '' }), processVersion };
    }
    case 'lightroom': {
      return lightroomEdit(entry.imported, { id: newId, name: '', processVersion });
    }
    case 'saved': {
      return structuredClone(entry.edit);
    }
  }
};

/**
The edit a save writes. A session changes only an edit it created: saving again changes that edit.
A saved edit from before, picked and saved unchanged, is made current as it is; changed, it is saved
as a new edit and the old one is kept. Camera original and a Lightroom edit always add one, so a
revert or a restore never replaces an edit already saved. A new edit is named by its preset, else
its film and the date, else the date.
*/
export const editToSave = (
  edit: Edit,
  {
    loaded,
    newId,
    createdInSession,
    presetName,
    filmName,
    now,
  }: {
    loaded: VersionEntry;
    /** The fresh id of this load: a new edit's. */
    newId: string;
    /** The edits this session has created, which it may change. */
    createdInSession: ReadonlySet<string>;
    /** The preset the edit was made from, once presets exist (#33). */
    presetName?: string;
    filmName: string | undefined;
    now: Date;
  },
): Edit => {
  if (loaded.kind === 'saved' && createdInSession.has(loaded.edit.id)) {
    return { ...edit, id: loaded.edit.id };
  }
  if (loaded.kind === 'saved' && loaded.edit.id === edit.id && sameParts(loaded.edit, edit)) {
    return edit;
  }
  return { ...edit, id: newId, name: editName({ preset: presetName, film: filmName, date: now }) };
};

export type ImportFlagsShown = {
  flags: ImportFlag[];
  /** A saved import whose Lightroom edit has changed since: its flags can no longer be derived. */
  stale: boolean;
};

/**
The import flags for the edit in the editor: a Lightroom edit's own, or those of the Lightroom edit a
saved edit was imported from. Once Lightroom has changed that edit, the crs: it was imported from is
gone from the sidecar, so its flags cannot be derived again; `stale` says so instead.
*/
export const importFlagsFor = (loaded: VersionEntry, entries: VersionEntry[]): ImportFlagsShown => {
  if (loaded.kind === 'lightroom') {
    return { flags: flagsToShow(loaded.imported.flags), stale: false };
  }
  if (loaded.kind === 'saved' && loaded.edit.importedFrom !== null) {
    const source = entries.find(
      (entry) => entry.kind === 'lightroom' && entry.imported.digest === loaded.edit.importedFrom,
    );
    return source?.kind === 'lightroom'
      ? { flags: flagsToShow(source.imported.flags), stale: false }
      : { flags: [], stale: true };
  }
  return { flags: [], stale: false };
};
