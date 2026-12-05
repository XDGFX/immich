import { editForEntry, editToSave, importFlagsFor, openingEntry, versionEntries } from '#lib/darkroom/versions.ts';
import { crsDigest, newEdit, type CrsSettings, type Edit } from '@immich/edit-model';

const settings: CrsSettings = {
  values: { HasSettings: 'True', CameraProfile: 'Kodak Gold 100 - N', Highlights2012: '-40', Exposure2012: '0.00' },
  lists: {},
  structs: {},
};
const lightroom = [
  { source: 'DSC_0001.xmp', kind: 'sidecar' as const, digest: crsDigest(settings), changed: false, settings },
];
const context = { raw: true, asShotWhite: null };

const saved = (id: string, exposure = 0): Edit => {
  const edit = newEdit({ id, name: `Edit ${id}` });
  edit.parts.light.exposure = exposure;
  return edit;
};

describe('versionEntries', () => {
  it('lists Camera original, the Lightroom edits, then the saved edits newest first', () => {
    const entries = versionEntries({ edits: [saved('a'), saved('b')], currentId: 'a', lightroom }, context);
    expect(entries.map((entry) => entry.key)).toEqual(['original', 'lightroom:DSC_0001.xmp', 'saved:b', 'saved:a']);
    expect(entries.filter((entry) => entry.kind === 'saved' && entry.current).map((entry) => entry.key)).toEqual([
      'saved:a',
    ]);
  });
});

describe('openingEntry', () => {
  it('opens the current edit, else the Lightroom edit, else Camera original', () => {
    expect(openingEntry(versionEntries({ edits: [saved('a')], currentId: 'a', lightroom }, context)).key).toBe(
      'saved:a',
    );
    expect(openingEntry(versionEntries({ edits: [], currentId: null, lightroom }, context)).key).toBe(
      'lightroom:DSC_0001.xmp',
    );
    expect(openingEntry(versionEntries({ edits: [], currentId: null, lightroom: [] }, context)).key).toBe('original');
  });
});

describe('the session rule', () => {
  const now = new Date(2026, 11, 5);
  const entries = versionEntries({ edits: [saved('old', 0.5)], currentId: 'old', lightroom }, context);
  const [original, fromLightroom, old] = entries;
  const none = new Set<string>();
  const base = { filmName: undefined, now };

  it('makes a saved edit picked and saved unchanged current as it is', () => {
    const edit = editForEntry(old, { newId: 'fresh', processVersion: 1 });
    expect(editToSave(edit, { ...base, loaded: old, newId: 'fresh', createdInSession: none })).toBe(edit);
  });

  it('saves a changed edit from before as a new edit, named for today, and keeps the old one', () => {
    const edit = editForEntry(old, { newId: 'fresh', processVersion: 1 });
    edit.parts.light.exposure = 1;

    const saving = editToSave(edit, { ...base, loaded: old, newId: 'fresh', createdInSession: none });

    expect(saving).toMatchObject({ id: 'fresh', name: '5 Dec 2026' });
    expect(old.kind === 'saved' && old.edit.parts.light.exposure).toBe(0.5);
  });

  it('changes, on a later save, only an edit this session created, keeping its name', () => {
    const mine = { ...saved('mine', 1), name: 'Warm print' };
    const entry = versionEntries({ edits: [mine], currentId: 'mine', lightroom }, context).at(2)!;
    const edit = editForEntry(entry, { newId: 'fresh', processVersion: 1 });
    edit.parts.light.exposure = 1.5;

    expect(
      editToSave(edit, { ...base, loaded: entry, newId: 'fresh', createdInSession: new Set(['mine']) }),
    ).toMatchObject({
      id: 'mine',
      name: 'Warm print',
    });
    // The same edit, not created in this session, is never changed in place.
    expect(editToSave(edit, { ...base, loaded: entry, newId: 'fresh', createdInSession: none }).id).toBe('fresh');
  });

  it('revert and restore add an edit, even after this session has saved one', () => {
    const created = new Set(['mine']);
    const reverted = editToSave(editForEntry(original, { newId: 'revert', processVersion: 1 }), {
      ...base,
      loaded: original,
      newId: 'revert',
      createdInSession: created,
    });
    expect(reverted).toMatchObject({ id: 'revert', importedFrom: null, parts: newEdit({ id: 'x', name: '' }).parts });

    const restored = editToSave(editForEntry(fromLightroom, { newId: 'restore', processVersion: 1 }), {
      ...base,
      loaded: fromLightroom,
      newId: 'restore',
      createdInSession: created,
    });
    expect(restored).toMatchObject({ id: 'restore', importedFrom: crsDigest(settings) });
    expect(restored.parts.cameraProfile.name).toBe('Adobe Standard');
    expect(restored.parts.light.highlights).toBe(-40);
  });

  it('names a new edit by its preset first, as the naming rule says', () => {
    const edit = editForEntry(original, { newId: 'n', processVersion: 1 });
    expect(
      editToSave(edit, {
        loaded: original,
        newId: 'n',
        createdInSession: none,
        presetName: 'Golden hour',
        filmName: 'Portra 400',
        now,
      }).name,
    ).toBe('Golden hour');
  });

  it('keeps the process version a saved edit was made with', () => {
    const made = { ...saved('pv1'), processVersion: 1 };
    const entry = versionEntries({ edits: [made], currentId: 'pv1', lightroom }, context).at(2)!;
    expect(editForEntry(entry, { newId: 's', processVersion: 2 }).processVersion).toBe(1);
  });
});

describe('importFlagsFor', () => {
  it("shows a Lightroom edit's flags, and an imported edit's while its Lightroom edit is unchanged", () => {
    const imported = { ...saved('imp'), importedFrom: crsDigest(settings) };
    const entries = versionEntries({ edits: [imported, saved('own')], currentId: 'imp', lightroom }, context);
    const byKey = (key: string) => entries.find((entry) => entry.key === key)!;

    const shown = importFlagsFor(byKey('lightroom:DSC_0001.xmp'), entries);
    expect(shown.stale).toBe(false);
    expect(shown.flags.map((flag) => flag.kind)).toContain('approximated');
    expect(shown.flags.map((flag) => flag.kind)).not.toContain('exact');
    expect(importFlagsFor(byKey('saved:imp'), entries)).toEqual(shown);
    expect(importFlagsFor(byKey('saved:own'), entries)).toEqual({ flags: [], stale: false });
  });

  it('says so, rather than showing nothing, once Lightroom has changed the edit an import came from', () => {
    const imported = { ...saved('imp'), importedFrom: 'crs-0000000000000000' };
    const entries = versionEntries({ edits: [imported], currentId: 'imp', lightroom }, context);
    expect(
      importFlagsFor(
        entries.find((entry) => entry.key === 'saved:imp')!,
        entries,
      ),
    ).toEqual({
      flags: [],
      stale: true,
    });
  });
});
