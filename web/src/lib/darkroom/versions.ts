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
  context: { raw: boolean; asShotWhite: Chromaticity | null },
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
The edit the darkroom loads for an entry. A saved edit keeps its own id, so the preview's grain
is the one its render has; Camera original and a Lightroom edit take the id this session saves to.
*/
export const editForEntry = (
  entry: VersionEntry,
  { sessionTarget, processVersion }: { sessionTarget: string; processVersion: number },
): Edit => {
  switch (entry.kind) {
    case 'original': {
      return { ...newEdit({ id: sessionTarget, name: '' }), processVersion };
    }
    case 'lightroom': {
      return lightroomEdit(entry.imported, { id: sessionTarget, name: '', processVersion });
    }
    case 'saved': {
      return structuredClone(entry.edit);
    }
  }
};

/**
The edit a save writes. A saved edit picked and saved unchanged is made current as it is.
Anything else is this session's edit: new on the session's first save, changed on later ones.
*/
export const editToSave = (
  edit: Edit,
  {
    loaded,
    sessionTarget,
    savedInSession,
    filmName,
    now,
  }: {
    loaded: VersionEntry;
    sessionTarget: string;
    savedInSession: boolean;
    filmName: string | undefined;
    now: Date;
  },
): Edit => {
  if (loaded.kind === 'saved' && loaded.edit.id === edit.id && sameParts(loaded.edit, edit)) {
    return edit;
  }
  const keepName = savedInSession && edit.id === sessionTarget && edit.name !== '';
  const name = keepName ? edit.name : editName({ film: filmName, date: now });
  return { ...edit, id: sessionTarget, name };
};

/**
The import flags to show for the edit in the editor: a Lightroom edit's own, or those of the
Lightroom edit a saved edit was imported from, while that Lightroom edit is unchanged.
*/
export const importFlagsFor = (loaded: VersionEntry, entries: VersionEntry[]): ImportFlag[] => {
  if (loaded.kind === 'lightroom') {
    return flagsToShow(loaded.imported.flags);
  }
  if (loaded.kind === 'saved' && loaded.edit.importedFrom !== null) {
    const source = entries.find(
      (entry) => entry.kind === 'lightroom' && entry.imported.digest === loaded.edit.importedFrom,
    );
    return source?.kind === 'lightroom' ? flagsToShow(source.imported.flags) : [];
  }
  return [];
};
