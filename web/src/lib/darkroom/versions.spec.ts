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

  it('makes a saved edit picked and saved unchanged current as it is', () => {
    const edit = editForEntry(old, { sessionTarget: 'session', processVersion: 1 });
    expect(
      editToSave(edit, { loaded: old, sessionTarget: 'session', savedInSession: false, filmName: undefined, now }),
    ).toBe(edit);
  });

  it("adds a new edit when a reopened edit is changed, named by the date, and changes that one on the session's next save", () => {
    const edit = editForEntry(old, { sessionTarget: 'session', processVersion: 1 });
    edit.parts.light.exposure = 1;

    const first = editToSave(edit, {
      loaded: old,
      sessionTarget: 'session',
      savedInSession: false,
      filmName: undefined,
      now,
    });
    expect(first).toMatchObject({ id: 'session', name: '5 Dec 2026' });

    const renamed = { ...first, name: 'Warm print' };
    const second = editToSave(renamed, {
      loaded: old,
      sessionTarget: 'session',
      savedInSession: true,
      filmName: undefined,
      now,
    });
    expect(second).toMatchObject({ id: 'session', name: 'Warm print' });
  });

  it("revert saves Camera original as this session's edit; restore saves the Lightroom edit with its digest", () => {
    const reverted = editToSave(editForEntry(original, { sessionTarget: 'session', processVersion: 1 }), {
      loaded: original,
      sessionTarget: 'session',
      savedInSession: false,
      filmName: undefined,
      now,
    });
    expect(reverted).toMatchObject({ id: 'session', importedFrom: null, parts: newEdit({ id: 'x', name: '' }).parts });

    const restored = editToSave(editForEntry(fromLightroom, { sessionTarget: 'session', processVersion: 1 }), {
      loaded: fromLightroom,
      sessionTarget: 'session',
      savedInSession: false,
      filmName: undefined,
      now,
    });
    expect(restored).toMatchObject({ id: 'session', importedFrom: crsDigest(settings) });
    expect(restored.parts.cameraProfile.name).toBe('Adobe Standard');
    expect(restored.parts.light.highlights).toBe(-40);
  });

  it('keeps the process version a saved edit was made with', () => {
    const made = { ...saved('pv1'), processVersion: 1 };
    const entry = versionEntries({ edits: [made], currentId: 'pv1', lightroom }, context)[2];
    expect(editForEntry(entry, { sessionTarget: 's', processVersion: 2 }).processVersion).toBe(1);
  });
});

describe('importFlagsFor', () => {
  it("shows a Lightroom edit's flags, and an imported edit's while its Lightroom edit is unchanged", () => {
    const imported = { ...saved('imp'), importedFrom: crsDigest(settings) };
    const entries = versionEntries({ edits: [imported, saved('own')], currentId: 'imp', lightroom }, context);
    const byKey = (key: string) => entries.find((entry) => entry.key === key)!;

    const kinds = importFlagsFor(byKey('lightroom:DSC_0001.xmp'), entries).map((flag) => flag.kind);
    expect(kinds).toContain('approximated');
    expect(kinds).not.toContain('exact');
    expect(importFlagsFor(byKey('saved:imp'), entries)).toEqual(
      importFlagsFor(byKey('lightroom:DSC_0001.xmp'), entries),
    );
    expect(importFlagsFor(byKey('saved:own'), entries)).toEqual([]);
  });
});
