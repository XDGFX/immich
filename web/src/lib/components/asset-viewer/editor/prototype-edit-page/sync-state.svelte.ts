// PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
// Shared by the sync variants: the real shoot (fetched read-only), the selection, the
// parts of an edit to sync, a per-asset fake edit map, a fake sync job and the clipboard.
// Nothing reaches the server.
import { AssetOrder, AssetTypeEnum, getAssetsByOriginalPath, searchAssets, type AssetResponseDto } from '@immich/sdk';
import { SvelteSet } from 'svelte/reactivity';
import { GROUPS, protoEdit, type Snapshot } from './prototype-state.svelte.ts';

// ---------------------------------------------------------------- parts

export type PartNode = { key: string; label: string; children?: { key: string; label: string }[] };

export const PART_TREE: PartNode[] = [
  {
    key: 'film',
    label: 'Film',
    children: [
      { key: 'film.stock', label: 'Stock' },
      { key: 'film.strength', label: 'Strength' },
      { key: 'film.grain', label: 'Grain' },
      { key: 'film.halation', label: 'Halation' },
    ],
  },
  { key: 'geometry', label: 'Geometry & lens' },
  { key: 'light', label: 'Light' },
  { key: 'colour', label: 'Colour' },
  { key: 'detail', label: 'Detail' },
  { key: 'grade', label: 'Grade' },
  { key: 'masks', label: 'Masks' },
  { key: 'crop', label: 'Crop & straighten' },
];

export const LEAVES = PART_TREE.flatMap((p) => (p.children ? p.children.map((c) => c.key) : [p.key]));

export type Parts = Record<string, boolean>;

/** Everything except crop and masks: those rarely carry from one frame to the next. */
export const defaultParts = (): Parts => Object.fromEntries(LEAVES.map((k) => [k, k !== 'crop' && k !== 'masks']));

const controlsOf = (group: string) => GROUPS.find((g) => g.key === group)?.controls.map((c) => c.key) ?? [];

/** Which slider values each leaf part carries. */
const LEAF_CONTROLS: Record<string, string[]> = {
  'film.strength': ['filmStrength'],
  'film.grain': ['grain'],
  'film.halation': ['halation'],
  geometry: ['distortion', 'vignette'],
  crop: ['angle'],
  light: controlsOf('light'),
  colour: controlsOf('colour'),
  detail: controlsOf('detail'),
  grade: controlsOf('grade'),
};

export function nodeState(parts: Parts, node: PartNode): 'all' | 'some' | 'none' {
  const keys = node.children ? node.children.map((c) => c.key) : [node.key];
  const on = keys.filter((k) => parts[k]).length;
  return on === keys.length ? 'all' : on === 0 ? 'none' : 'some';
}

export function setNode(parts: Parts, node: PartNode, value: boolean) {
  for (const k of node.children ? node.children.map((c) => c.key) : [node.key]) {
    parts[k] = value;
  }
}

export function setAll(parts: Parts, value: boolean) {
  for (const k of LEAVES) {
    parts[k] = value;
  }
}

/** "Film, Light, Colour", or "Film (stock, grain), Light" when Film is only partly ticked. */
export function partsLabel(parts: Parts) {
  const names: string[] = [];
  for (const node of PART_TREE) {
    const s = nodeState(parts, node);
    if (s === 'all') {
      names.push(node.label);
    } else if (s === 'some') {
      const sub = node.children!.filter((c) => parts[c.key]).map((c) => c.label.toLowerCase());
      names.push(`${node.label} (${sub.join(', ')})`);
    }
  }
  return names.length ? names.join(', ') : 'nothing';
}

/** The target with the ticked parts of the source copied over it; unticked parts kept. */
export function merge(source: Snapshot, target: Snapshot | undefined, parts: Parts): Snapshot {
  const src = $state.snapshot(source) as Snapshot;
  const out = target ? ($state.snapshot(target) as Snapshot) : blank();
  for (const leaf of LEAVES) {
    if (!parts[leaf]) {
      continue;
    }
    if (leaf === 'film.stock') {
      out.film = src.film;
    } else if (leaf === 'masks') {
      out.masks = structuredClone(src.masks);
    } else {
      for (const k of LEAF_CONTROLS[leaf] ?? []) {
        out.values[k] = src.values[k];
      }
    }
  }
  return out;
}

function blank(): Snapshot {
  const values: Record<string, number> = {};
  for (const g of GROUPS) {
    for (const c of g.controls) {
      values[c.key] = c.key === 'filmStrength' ? 100 : 0;
    }
  }
  return { values, film: 'None', masks: [] };
}

// ---------------------------------------------------------------- per-asset edits

/** Fake edits of the other originals in the shoot, keyed by asset id. */
export const edits = $state<Record<string, Snapshot>>({});

export function tileFilter(id: string) {
  if (id === shoot.sourceId) {
    return protoEdit.filter(protoEdit.current, false);
  }
  return edits[id] ? protoEdit.filter(edits[id], false) : 'none';
}

export const isEdited = (id: string) => id === shoot.sourceId || !!edits[id];

export function alreadyEditedLine(ids: string[]) {
  const n = ids.filter((id) => edits[id]).length;
  if (n === 0) {
    return 'None of them have edits yet.';
  }
  return `${n} already ${n === 1 ? 'has' : 'have'} edits: synced parts replace theirs, other parts kept.`;
}

// ---------------------------------------------------------------- the shoot

const hash = (s: string) => [...s].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);

class Shoot {
  assets = $state<AssetResponseDto[]>([]);
  label = $state('');
  loading = $state(false);
  error = $state('');
  sourceId = $state('');
  sourceName = $state('');
  ratingsFaked = $state(false);

  /** One day's folder of the library; falls back to the local day when the folder is tiny. */
  async load(asset: AssetResponseDto) {
    if (this.sourceId === asset.id) {
      return;
    }
    this.sourceId = asset.id;
    this.sourceName = asset.originalFileName;
    this.assets = [asset];
    selection.clear();
    selection.ids.add(asset.id);
    selection.active = asset.id;
    this.loading = true;
    this.error = '';
    const day = asset.localDateTime.slice(0, 10);
    try {
      const folder = asset.originalPath.slice(0, asset.originalPath.lastIndexOf('/'));
      let list = await getAssetsByOriginalPath({ path: folder });
      let label = `folder ${folder.split('/').slice(-2).join('/')}`;
      if (list.length > 500) {
        list = list.filter((a) => a.localDateTime.startsWith(day));
        label += ` · ${day}`;
      }
      if (list.length < 2) {
        const start = Date.parse(`${day}T00:00:00Z`);
        const res = await searchAssets({
          metadataSearchDto: {
            takenAfter: new Date(start - 14 * 3600e3).toISOString(),
            takenBefore: new Date(start + 38 * 3600e3).toISOString(),
            type: AssetTypeEnum.Image,
            order: AssetOrder.Asc,
            withExif: true,
            size: 1000,
          },
        });
        list = res.assets.items.filter((a) => a.localDateTime.startsWith(day));
        label = `day ${day}`;
      }
      list = list.filter((a) => a.type === AssetTypeEnum.Image);
      if (!list.some((a) => a.id === asset.id)) {
        list = [asset, ...list];
      }
      this.assets = list;
      this.label = label;
      this.ratingsFaked = list.every((a) => !a.exifInfo?.rating);
      this.seed();
    } catch (error) {
      this.error = String(error);
      this.assets = [asset];
      this.label = 'just this photo';
    } finally {
      this.loading = false;
    }
  }

  /** A few originals start out already edited, so "already have edits" means something. */
  private seed() {
    const looks = ['Soft daylight', 'Contrasty mono', 'Slide punch', 'Night tungsten'];
    this.assets.forEach((a, i) => {
      if (a.id !== this.sourceId && i % 9 === 4 && !edits[a.id]) {
        edits[a.id] = protoEdit.withPreset(blank(), looks[hash(a.id) % looks.length]);
      }
    });
  }

  rating(a: AssetResponseDto) {
    return a.exifInfo?.rating ?? (this.ratingsFaked ? hash(a.id) % 6 : 0);
  }

  get targets() {
    return this.assets.filter((a) => a.id !== this.sourceId);
  }
}

export const shoot = new Shoot();

export type Pick = 'all' | 'favourites' | 'rated' | 'unedited';
export const PICKS: { key: Pick; label: string }[] = [
  { key: 'all', label: 'all' },
  { key: 'favourites', label: 'favourites' },
  { key: 'rated', label: '★3+' },
  { key: 'unedited', label: 'unedited' },
];

export function matches(a: AssetResponseDto, pick: Pick) {
  switch (pick) {
    case 'favourites': {
      return a.isFavorite;
    }
    case 'rated': {
      return shoot.rating(a) >= 3;
    }
    case 'unedited': {
      return !isEdited(a.id);
    }
    default: {
      return true;
    }
  }
}

// ---------------------------------------------------------------- selection

class Selection {
  ids = new SvelteSet<string>();
  active = $state<string | null>(null);
  private anchor: string | null = null;

  /** Plain click selects just this frame, unless `plainToggles` (contact-sheet style). */
  click(
    id: string,
    e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
    list: AssetResponseDto[],
    plainToggles = false,
  ) {
    if (e.shiftKey && this.anchor) {
      const a = list.findIndex((x) => x.id === this.anchor);
      const b = list.findIndex((x) => x.id === id);
      if (a !== -1 && b !== -1) {
        for (const x of list.slice(Math.min(a, b), Math.max(a, b) + 1)) {
          this.ids.add(x.id);
        }
      }
    } else if (e.metaKey || e.ctrlKey || plainToggles) {
      if (this.ids.has(id)) {
        this.ids.delete(id);
      } else {
        this.ids.add(id);
      }
      this.anchor = id;
    } else {
      this.ids.clear();
      this.ids.add(id);
      this.anchor = id;
    }
    this.active = id;
  }

  set(list: AssetResponseDto[]) {
    this.ids.clear();
    for (const a of list) {
      this.ids.add(a.id);
    }
  }

  add(list: AssetResponseDto[]) {
    for (const a of list) {
      this.ids.add(a.id);
    }
  }

  clear() {
    this.ids.clear();
    this.anchor = null;
  }

  /** Targets of a sync: the selection without the source. */
  get targets() {
    return [...this.ids].filter((id) => id !== shoot.sourceId);
  }
}

export const selection = new Selection();

// ---------------------------------------------------------------- the sync job

export type TileState = 'queued' | 'rendering' | 'done';
const PER_SECOND = 20;

class SyncJob {
  status = $state<'idle' | 'running' | 'finished' | 'cancelled' | 'undone'>('idle');
  targets = $state<string[]>([]);
  done = $state(0);
  what = $state('');
  private order = new Map<string, number>();
  private before = new Map<string, Snapshot | undefined>();
  private source: Snapshot | null = null;
  private parts: Parts = {};
  private timer: ReturnType<typeof setInterval> | undefined;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private entry: { label: string; snap: Snapshot } | null = null;

  start(targets: string[], source: Snapshot, parts: Parts) {
    if (this.status === 'running' || targets.length === 0) {
      return;
    }
    clearTimeout(this.toastTimer);
    this.targets = targets;
    this.order = new Map(targets.map((id, i) => [id, i]));
    this.before = new Map();
    this.source = $state.snapshot(source) as Snapshot;
    this.parts = { ...parts };
    this.what = partsLabel(parts);
    this.done = 0;
    this.status = 'running';
    this.timer = setInterval(() => this.tick(), 1000 / PER_SECOND);
  }

  private tick() {
    const id = this.targets[this.done];
    this.before.set(id, edits[id] ? ($state.snapshot(edits[id]) as Snapshot) : undefined);
    edits[id] = merge(this.source!, edits[id], this.parts);
    this.done++;
    if (this.done >= this.targets.length) {
      this.stop('finished');
    }
  }

  cancel() {
    if (this.status === 'running') {
      this.stop(this.done > 0 ? 'cancelled' : 'idle');
    }
  }

  private stop(status: 'finished' | 'cancelled' | 'idle') {
    clearInterval(this.timer);
    this.status = status;
    if (status !== 'idle') {
      this.entry = { label: `Sync to ${this.done} photos`, snap: $state.snapshot(protoEdit.current) as Snapshot };
      protoEdit.history = [...protoEdit.history.slice(0, protoEdit.cursor + 1), this.entry];
      protoEdit.cursor = protoEdit.history.length - 1;
      this.toastTimer = setTimeout(() => this.dismiss(), 12_000);
    }
  }

  /** One step back for every target, and the single history entry goes with it. */
  undo() {
    for (const id of this.targets.slice(0, this.done)) {
      const prev = this.before.get(id);
      if (prev) {
        edits[id] = prev;
      } else {
        delete edits[id];
      }
    }
    if (this.entry) {
      const i = protoEdit.history.indexOf(this.entry);
      if (i !== -1) {
        protoEdit.history = protoEdit.history.filter((h) => h !== this.entry);
        protoEdit.cursor = Math.min(protoEdit.cursor, protoEdit.history.length - 1);
      }
      this.entry = null;
    }
    this.status = 'undone';
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.dismiss(), 4000);
  }

  dismiss() {
    if (this.status !== 'running') {
      this.status = 'idle';
      this.order = new Map();
      this.targets = [];
    }
  }

  tileState(id: string): TileState | null {
    const i = this.order.get(id);
    if (i === undefined || this.status === 'idle' || this.status === 'undone') {
      return null;
    }
    if (i < this.done) {
      return 'done';
    }
    if (this.status !== 'running') {
      return null;
    }
    return i < this.done + 3 ? 'rendering' : 'queued';
  }

  get statusLine() {
    const n = this.targets.length;
    switch (this.status) {
      case 'running': {
        return `Syncing ${this.done + 1 > n ? n : this.done + 1} of ${n} · rendering previews`;
      }
      case 'finished': {
        return `Synced ${this.what} to ${n} photos`;
      }
      case 'cancelled': {
        return `Stopped: ${this.done} of ${n} synced. Those ${this.done} keep the sync; the other ${n - this.done} are unchanged`;
      }
      case 'undone': {
        return `Sync undone: ${this.done} photos are back as they were`;
      }
      default: {
        return '';
      }
    }
  }
}

export const job = new SyncJob();

// ---------------------------------------------------------------- clipboard and UI flags

export type Clipboard = { parts: Parts; label: string; from: string; snap: Snapshot };

export const clip = $state<{ board: Clipboard | null }>({ board: null });

export function copyToClipboard(parts: Parts) {
  clip.board = {
    parts: { ...parts },
    label: partsLabel(parts),
    from: shoot.sourceName,
    snap: $state.snapshot(protoEdit.current) as Snapshot,
  };
}

export const syncUi = $state({
  parts: defaultParts(),
  /** Variant 1 sync dialog, variant 2 copy dialog, variant 2 paste sheet. */
  dialog: false,
  copyDialog: false,
  pasteSheet: false,
  pasteTargets: [] as string[],
  /** Variant 3: the centre shows the whole shoot. */
  sheet: false,
  autoSync: false,
  readout: true,
});

/** Esc closes the innermost sync surface first; true when it did. */
export function syncEscape() {
  if (syncUi.dialog || syncUi.copyDialog || syncUi.pasteSheet) {
    syncUi.dialog = syncUi.copyDialog = syncUi.pasteSheet = false;
    return true;
  }
  if (syncUi.sheet) {
    syncUi.sheet = false;
    return true;
  }
  return false;
}

/** Darkroom palette for sync surfaces rendered outside the editor (the timeline). */
export const DARKROOM_VARS =
  '--wall:#221f1c;--bench:#1a1816;--line:#34302b;--ink:#efe6d8;--muted:#8d8174;--safe:#c0392b;font-family:"Barlow Semi Condensed",sans-serif;color:var(--ink)';
