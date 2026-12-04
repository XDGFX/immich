// PROTOTYPE, throwaway (XDGFX/immich#21): an original's edits, process versions and flags, as stub
// data in memory. ?edits=A|B|C picks how they appear in Safelight (H); the yellow pill bottom left
// switches the scenario. Nothing touches a sidecar.
import { replaceState } from '$app/navigation';
import { page } from '$app/state';
import { FILMS, protoEdit, type Snapshot } from './prototype-state.svelte.ts';

export const EDIT_STYLES = {
  A: 'Edits list + notice bar',
  B: 'Header menu + inline marks',
  C: 'Contact sheet of edits',
} as const;
export type EditStyle = keyof typeof EDIT_STYLES;

const initial = typeof window === 'undefined' ? null : new URL(window.location.href).searchParams.get('edits');
export const editsUi = $state<{ style: EditStyle }>({
  style: initial && initial in EDIT_STYLES ? (initial as EditStyle) : 'A',
});

export function setEditStyle(style: EditStyle) {
  editsUi.style = style;
  const url = new URL(window.location.href);
  url.searchParams.set('edits', style);
  replaceState(url, page.state);
}

/** The scenario switches: what the sidecar holds for this photo. */
export const scenario = $state({
  lightroom: true,
  oldProcess: true,
  changedInLightroom: false,
  unreadable: false,
  importFlags: true,
});

export const CURRENT_PROCESS = 2;

export type FlagLevel = 'approximated' | 'dropped';
/** One setting of a Lightroom import that didn't come across exactly. */
export type ImportFlag = { label: string; level: FlagLevel; why: string; group: string; control?: string };

export const IMPORT_FLAGS: ImportFlag[] = [
  {
    label: 'Camera profile',
    level: 'approximated',
    why: 'VSCO Kodak Gold 100 isn’t available, so Adobe Standard is used with your sliders kept.',
    group: 'colour',
  },
  {
    label: 'Highlights',
    level: 'approximated',
    why: 'Same slider value; the engine recovers highlights differently, so the result is close, not equal.',
    group: 'light',
    control: 'highlights',
  },
  {
    label: 'Shadows',
    level: 'approximated',
    why: 'Same slider value; lifted a little less than Lightroom does.',
    group: 'light',
    control: 'shadows',
  },
  {
    label: 'Clarity',
    level: 'approximated',
    why: 'Clarity +20 became local contrast in Detail; close, not equal.',
    group: 'detail',
    control: 'sharpen',
  },
  {
    label: 'Sky mask',
    level: 'dropped',
    why: 'AI masks can’t be recreated. The mask is kept, empty, with its settings (Exposure −0.4), so you can paint it.',
    group: 'mask',
  },
];

export type EditKind = 'original' | 'lightroom' | 'saved';
export type EditEntry = {
  id: string;
  kind: EditKind;
  name: string;
  /** When it was saved, or where it comes from for the two that are never stored. */
  when: string;
  process: number | null;
  snap: Snapshot;
  /** Made from the Lightroom edit, so it carries the import flags. */
  imported: boolean;
};

const blank = (): Snapshot => ({
  values: Object.fromEntries(
    Object.entries(protoEdit.current.values).map(([k]) => [k, k === 'filmStrength' ? 100 : 0]),
  ),
  film: 'None',
  masks: [],
});
const film = (name: string) => FILMS.find((f) => f.name === name)?.name ?? 'None';

function lightroomSnap(): Snapshot {
  const s = blank();
  Object.assign(s.values, { exposure: 0.35, highlights: -45, shadows: 30, temp: 18, vibrance: 15, sharpen: 40 });
  if (scenario.changedInLightroom) {
    // Edited again in Lightroom after it was imported: brighter and warmer.
    Object.assign(s.values, { exposure: 0.7, temp: 30, contrast: 12 });
  }
  return s;
}

class EditsState {
  saved = $state<EditEntry[]>([]);
  currentId = $state('e1');
  /** Before/after of a process update, shown on the photo. */
  comparing = $state(false);
  /** Variant B: hold-to-compare from the status popover; which process the photo shows meanwhile. */
  holding = $state<null | 'old' | 'new'>(null);
  /** Variant C's strip of prints. */
  stripOpen = $state(true);
  /** Variant A: the import flags listed under the notice. */
  flagsOpen = $state(false);
  /** The recorded crs: digest was brought up to date with "Keep mine". */
  digestAcked = $state(false);
  nextId = 3;

  constructor() {
    this.reset();
  }

  reset() {
    const imported = $state.snapshot(lightroomSnap()) as Snapshot;
    imported.masks = [{ id: 900, kind: 'Brush', name: 'Sky (empty, from Lightroom)', exposure: -0.4 }];
    const mono = blank();
    Object.assign(mono.values, { exposure: 0.2, contrast: 25, grain: 30 });
    mono.film = film('Delta 3200');
    this.saved = [
      {
        id: 'e1',
        kind: 'saved',
        name: 'Imported from Lightroom',
        when: '12 Mar 2024',
        process: scenario.oldProcess ? 1 : 2,
        snap: imported,
        imported: true,
      },
      {
        id: 'e2',
        kind: 'saved',
        name: 'Night Delta 3200',
        when: '2 Nov 2026',
        process: 2,
        snap: mono,
        imported: false,
      },
    ];
    this.currentId = 'e1';
    this.comparing = false;
    this.digestAcked = false;
    this.load();
  }

  /** Everything you can choose between: the two that are never stored, then ff:Edits newest first. */
  get entries(): EditEntry[] {
    const fixed: EditEntry[] = [
      {
        id: 'original',
        kind: 'original',
        name: 'Camera original',
        when: 'No edit',
        process: null,
        snap: blank(),
        imported: false,
      },
    ];
    if (scenario.lightroom) {
      fixed.push({
        id: 'lightroom',
        kind: 'lightroom',
        name: 'Lightroom edit',
        when: scenario.changedInLightroom ? 'In the sidecar, changed since import' : 'In the sidecar',
        process: null,
        snap: lightroomSnap(),
        imported: true,
      });
    }
    return [...fixed, ...[...this.saved].reverse()];
  }

  get current(): EditEntry {
    return this.entries.find((e) => e.id === this.currentId) ?? this.entries[0];
  }

  get oldProcess() {
    const p = this.current.process;
    return p !== null && p < CURRENT_PROCESS;
  }

  get importFlags(): ImportFlag[] {
    return scenario.importFlags && this.current.imported ? IMPORT_FLAGS : [];
  }

  flagFor(control: string) {
    return this.importFlags.find((f) => f.control === control);
  }
  flagsIn(group: string) {
    return this.importFlags.filter((f) => f.group === group);
  }

  get changedInLightroom() {
    return scenario.lightroom && scenario.changedInLightroom && !this.digestAcked && this.current.imported;
  }

  /** How many things the photo is flagged for, for one status mark. */
  get flagCount() {
    return (
      Number(this.oldProcess) +
      Number(this.changedInLightroom) +
      Number(scenario.unreadable) +
      Number(this.importFlags.length > 0)
    );
  }

  private load() {
    const e = this.current;
    protoEdit.current = structuredClone($state.snapshot(e.snap) as Snapshot);
    protoEdit.history = [{ label: `Edit: ${e.name}`, snap: structuredClone($state.snapshot(e.snap) as Snapshot) }];
    protoEdit.cursor = 0;
    this.comparing = false;
  }

  choose(id: string) {
    this.currentId = id;
    this.load();
  }

  private add(name: string, snap: Snapshot, imported: boolean) {
    const id = `e${this.nextId++}`;
    this.saved = [
      ...this.saved,
      {
        id,
        kind: 'saved',
        name,
        when: 'Today',
        process: CURRENT_PROCESS,
        snap: structuredClone($state.snapshot(snap) as Snapshot),
        imported,
      },
    ];
    this.currentId = id;
    this.load();
  }

  /** "Update to current process": a new edit on the current process; the old one stays as it was. */
  updateProcess() {
    const e = this.current;
    this.add(e.name, e.snap, e.imported);
  }

  /** "Restore Lightroom edit": the current importer run again on crs:, saved as a new edit. */
  reimport() {
    this.digestAcked = false;
    this.add('Imported from Lightroom', lightroomSnap(), true);
  }

  /** "Keep mine": record Lightroom's new digest so the flag clears; nothing else changes. */
  keepMine() {
    this.digestAcked = true;
  }

  /** "Revert to original": an explicit empty edit, saved as current. */
  revert() {
    this.add('Camera original', blank(), false);
  }
}

export const edits = new EditsState();

/** Stand-in for the difference a process version makes: process 1 is flatter and brighter. */
export function processFilter(snap: Snapshot, processVersion: number | null) {
  const base = protoEdit.filter(snap, false);
  return processVersion === 1 ? `${base} contrast(0.86) saturate(0.82) brightness(1.06)` : base;
}
