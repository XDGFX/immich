// PROTOTYPE, throwaway: answers "What does the edit page look like?" (XDGFX/immich#9).
// Fake edit state shared by the round-2 variants. CSS filters stand in for the
// Fotufilm render; nothing is saved.

export type Control = { key: string; label: string; min: number; max: number; step?: number };
export type Group = { key: string; label: string; controls: Control[] };

/** `id` is Fotufilm's stock id (its profile's file name); canister photos are keyed by it. */
export type FilmStock = {
  id: string;
  name: string;
  iso: number;
  kind: 'colour' | 'slide' | 'mono' | 'tungsten';
  code: string;
};

/** Seven of Fotufilm's 47 stocks, enough to judge the browser; the engine's full list replaces these. */
export const FILMS: FilmStock[] = [
  { id: 'none', name: 'None', iso: 0, kind: 'colour', code: '—' },
  { id: 'portra400', name: 'Portra 400', iso: 400, kind: 'colour', code: 'CN 400' },
  { id: 'ektar100', name: 'Ektar 100', iso: 100, kind: 'colour', code: 'CN 100' },
  { id: 'gold200', name: 'Gold 200', iso: 200, kind: 'colour', code: 'CC 200' },
  { id: 'velvia50', name: 'Velvia 50', iso: 50, kind: 'slide', code: 'E6 50' },
  { id: 'cinestill800t', name: 'CineStill 800T', iso: 800, kind: 'tungsten', code: 'T 800' },
  { id: 'trix400', name: 'Tri-X 400', iso: 400, kind: 'mono', code: 'BW 400' },
  { id: 'delta3200', name: 'Delta 3200', iso: 3200, kind: 'mono', code: 'BW 3200' },
];

/** In panel order: Film first, then the engine's order. */
export const GROUPS: Group[] = [
  {
    key: 'film',
    label: 'Film',
    controls: [
      { key: 'filmStrength', label: 'Strength', min: 0, max: 100 },
      { key: 'grain', label: 'Grain', min: 0, max: 100 },
      { key: 'halation', label: 'Halation', min: 0, max: 100 },
    ],
  },
  {
    key: 'geometry',
    label: 'Geometry & lens',
    controls: [
      { key: 'angle', label: 'Straighten', min: -45, max: 45, step: 0.1 },
      { key: 'distortion', label: 'Distortion', min: -100, max: 100 },
      { key: 'vignette', label: 'Lens vignetting', min: -100, max: 100 },
    ],
  },
  {
    key: 'light',
    label: 'Light',
    controls: [
      { key: 'exposure', label: 'Exposure', min: -5, max: 5, step: 0.05 },
      { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
      { key: 'highlights', label: 'Highlights', min: -100, max: 100 },
      { key: 'shadows', label: 'Shadows', min: -100, max: 100 },
      { key: 'whites', label: 'Whites', min: -100, max: 100 },
      { key: 'blacks', label: 'Blacks', min: -100, max: 100 },
    ],
  },
  {
    key: 'colour',
    label: 'Colour',
    controls: [
      { key: 'temp', label: 'Temperature', min: -100, max: 100 },
      { key: 'tint', label: 'Tint', min: -100, max: 100 },
      { key: 'vibrance', label: 'Vibrance', min: -100, max: 100 },
      { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
    ],
  },
  {
    key: 'detail',
    label: 'Detail',
    controls: [
      { key: 'sharpen', label: 'Sharpening', min: 0, max: 150 },
      { key: 'noise', label: 'Noise reduction', min: 0, max: 100 },
    ],
  },
  {
    key: 'grade',
    label: 'Grade',
    controls: [
      { key: 'gradeShadowHue', label: 'Shadows hue', min: 0, max: 360 },
      { key: 'gradeShadowAmt', label: 'Shadows amount', min: 0, max: 100 },
      { key: 'gradeMidHue', label: 'Midtones hue', min: 0, max: 360 },
      { key: 'gradeMidAmt', label: 'Midtones amount', min: 0, max: 100 },
      { key: 'gradeHighHue', label: 'Highlights hue', min: 0, max: 360 },
      { key: 'gradeHighAmt', label: 'Highlights amount', min: 0, max: 100 },
    ],
  },
];

const ALL = GROUPS.flatMap((g) => g.controls);
export const defaultOf = (key: string) => (key === 'filmStrength' ? 100 : 0);

export type Mask = {
  id: number;
  kind: 'Brush' | 'Linear gradient' | 'Radial gradient';
  name: string;
  exposure: number;
};
export type Snapshot = { values: Record<string, number>; film: string; masks: Mask[] };

const defaults = (): Snapshot => ({
  values: Object.fromEntries(ALL.map((c) => [c.key, defaultOf(c.key)])),
  film: 'None',
  masks: [],
});

export type Preset = { name: string; apply: Record<string, number>; film?: string; partial?: boolean };

export const PRESETS: Preset[] = [
  {
    name: 'Everyday',
    film: 'Portra 400',
    apply: { temp: 12, highlights: -25, shadows: 18, grain: 22, halation: 15 },
  },
  { name: 'Soft daylight', film: 'Ektar 100', apply: { highlights: -40, shadows: 30, contrast: -10 } },
  { name: 'Contrasty mono', film: 'Tri-X 400', apply: { contrast: 35, blacks: -20, grain: 45 } },
  { name: 'Slide punch', film: 'Velvia 50', apply: { contrast: 15, vibrance: 20 } },
  { name: 'Night tungsten', film: 'CineStill 800T', apply: { temp: -25, halation: 60 } },
  { name: 'Lift shadows', apply: { shadows: 40, blacks: 10 }, partial: true },
  {
    name: 'Warm grade',
    apply: { gradeShadowHue: 30, gradeShadowAmt: 25, gradeHighHue: 45, gradeHighAmt: 15 },
    partial: true,
  },
];

export const DEFAULT_PRESET = 'Everyday';

export type Compare = 'single' | 'split' | 'side';
export type Mode = 'develop' | 'crop' | 'mask';

class PrototypeEdit {
  current = $state<Snapshot>(defaults());
  history = $state<{ label: string; snap: Snapshot }[]>([]);
  cursor = $state(0);
  showBefore = $state(false);
  compare = $state<Compare>('single');
  mode = $state<Mode>('develop');
  panelsHidden = $state(false);
  filmstrip = $state(true);
  /** Groups switched off with their panel switch; they drop out of the render. */
  off = $state<Record<string, boolean>>({});
  /** Preset being hovered: shown on the main photo without being applied. */
  hoverPreset = $state<string | null>(null);
  /** Film stock being hovered: previewed on the main photo without being applied. */
  hoverFilm = $state<string | null>(null);
  copied = $state(false);
  nextMaskId = 1;

  constructor() {
    this.openUnedited();
  }

  /** An unedited original gets the default preset, copied in. */
  openUnedited() {
    const snap = this.withPreset(defaults(), DEFAULT_PRESET);
    this.current = snap;
    this.history = [{ label: `Default preset: ${DEFAULT_PRESET}`, snap: structuredClone(snap) }];
    this.cursor = 0;
    this.off = {};
    this.mode = 'develop';
    this.showBefore = false;
    this.hoverPreset = null;
  }

  private commit(label: string) {
    this.history = [
      ...this.history.slice(0, this.cursor + 1),
      { label, snap: $state.snapshot(this.current) as Snapshot },
    ];
    this.cursor = this.history.length - 1;
  }

  set(key: string, value: number) {
    this.current.values[key] = value;
  }

  done(key: string) {
    this.commit(`${this.labelOf(key)} ${this.fmt(this.current.values[key])}`);
  }

  labelOf(key: string) {
    return ALL.find((c) => c.key === key)?.label ?? key;
  }

  isDefault(key: string) {
    return this.current.values[key] === defaultOf(key);
  }

  fmt(v: number) {
    return (v > 0 ? '+' : '') + (Math.round(v * 100) / 100).toString();
  }

  setFilm(film: string) {
    this.current.film = film;
    this.commit(`Film: ${film}`);
  }

  reset(key: string) {
    this.current.values[key] = defaultOf(key);
    this.commit(`Reset ${this.labelOf(key)}`);
  }

  /** Pure: the snapshot with a preset's settings copied in. Safe to call while rendering. */
  withPreset(snap: Snapshot, name: string): Snapshot {
    const p = PRESETS.find((x) => x.name === name);
    if (!p) {
      return snap;
    }
    const base = $state.snapshot(snap) as Snapshot;
    return { ...base, values: { ...base.values, ...p.apply }, film: p.film ?? base.film };
  }

  applyPreset(name: string) {
    this.current = this.withPreset(this.current, name);
    this.hoverPreset = null;
    this.commit(`Preset: ${name}`);
  }

  toggleGroup(key: string) {
    this.off[key] = !this.off[key];
  }

  addMask(kind: Mask['kind']) {
    this.current.masks.push({ id: this.nextMaskId, kind, name: `${kind} ${this.nextMaskId}`, exposure: 0 });
    this.nextMaskId++;
    this.commit(`Add ${kind.toLowerCase()}`);
  }

  removeMask(id: number) {
    this.current.masks = this.current.masks.filter((m) => m.id !== id);
    this.commit('Delete mask');
  }

  undo() {
    if (this.cursor > 0) {
      this.jump(this.cursor - 1);
    }
  }

  redo() {
    if (this.cursor < this.history.length - 1) {
      this.jump(this.cursor + 1);
    }
  }

  jump(i: number) {
    this.cursor = i;
    this.current = structuredClone($state.snapshot(this.history[i].snap)) as Snapshot;
  }

  resetAll() {
    this.current = defaults();
    this.commit('Reset all');
  }

  copy() {
    this.copied = true;
  }

  changedCount(group: Group) {
    return group.controls.filter((c) => !this.isDefault(c.key)).length;
  }

  /** What the main photo shows: the hovered preset if any, else the edit. */
  shown(): Snapshot {
    if (this.hoverFilm) {
      return { ...this.current, film: this.hoverFilm };
    }
    return this.hoverPreset ? this.withPreset(this.current, this.hoverPreset) : this.current;
  }

  /** Values after panel switches: a switched-off group renders at its defaults. */
  private effective(snap: Snapshot, honourSwitches: boolean) {
    const v = { ...snap.values };
    let film = snap.film;
    if (honourSwitches) {
      for (const g of GROUPS) {
        if (this.off[g.key]) {
          for (const c of g.controls) {
            v[c.key] = defaultOf(c.key);
          }
          if (g.key === 'film') {
            film = 'None';
          }
        }
      }
    }
    return { v, film, masks: honourSwitches && this.off.masks ? [] : snap.masks };
  }

  /** CSS stand-in for the render. `live` honours before/after and panel switches. */
  filter(snap: Snapshot = this.shown(), live = true) {
    if (live && this.showBefore) {
      return 'none';
    }
    const { v, film, masks } = this.effective(snap, live);
    const stock = FILMS.find((f) => f.name === film) ?? FILMS[0];
    const s = film === 'None' ? 0 : v.filmStrength / 100;
    const mono = stock.kind === 'mono' ? s : 0;
    const warm = stock.kind === 'colour' ? 0.15 * s : 0;
    const cool = stock.kind === 'tungsten' ? 25 * s : 0;
    const pop = stock.kind === 'slide' ? 0.3 * s : 0;
    const maskExp = masks.reduce((a, m) => a + m.exposure * 0.3, 0);
    const grade = (v.gradeShadowAmt + v.gradeMidAmt + v.gradeHighAmt) / 300;
    const gradeHue =
      (v.gradeShadowHue * v.gradeShadowAmt + v.gradeMidHue * v.gradeMidAmt + v.gradeHighHue * v.gradeHighAmt) /
      300 /
      10;
    return [
      `brightness(${Math.pow(2, (v.exposure + maskExp) * 0.5) * (1 + (v.shadows - v.highlights) / 600)})`,
      `contrast(${1 + v.contrast / 150 + (v.whites - v.blacks) / 400 + pop})`,
      `saturate(${Math.max(0, 1 + (v.saturation + v.vibrance * 0.5) / 100 + pop)})`,
      `sepia(${Math.max(0, v.temp) / 200 + warm + grade * 0.4})`,
      `hue-rotate(${v.tint * 0.3 - Math.min(0, v.temp) * 0.4 + cool + gradeHue}deg)`,
      `grayscale(${mono})`,
      `blur(${v.noise / 200}px)`,
    ].join(' ');
  }

  transform(snap: Snapshot = this.shown()) {
    if (this.showBefore || this.off.geometry) {
      return 'none';
    }
    return `rotate(${snap.values.angle}deg) scale(${1 + Math.abs(snap.values.angle) / 60 + snap.values.distortion / 1000})`;
  }

  vignette(snap: Snapshot = this.shown()) {
    const v = this.showBefore || this.off.geometry ? 0 : -snap.values.vignette;
    return v === 0
      ? 'none'
      : `radial-gradient(ellipse at center, transparent 45%, rgba(${v > 0 ? '0,0,0' : '255,255,255'},${Math.abs(v) / 140}) 100%)`;
  }

  grain(snap: Snapshot = this.shown()) {
    return this.showBefore || this.off.film || snap.film === 'None' ? 0 : snap.values.grain / 250;
  }

  /** Close a sub-mode first; true when there was nothing to close. */
  escape() {
    if (this.mode !== 'develop') {
      this.mode = 'develop';
      return false;
    }
    return true;
  }
}

export const protoEdit = new PrototypeEdit();

/** Round 3 (XDGFX/immich#17): three looks for the agreed layout. */
export type Look = 'print' | 'instrument' | 'gallery';

export const VARIANTS = [
  { key: '0', name: "Immich's current editor" },
  { key: 'B', name: 'Round 2 darkroom' },
  { key: 'D', name: 'Print' },
  { key: 'E', name: 'Instrument' },
  { key: 'F', name: 'Gallery' },
  { key: 'G', name: 'Gallery, black' },
  { key: 'P', name: 'Round 2 phone' },
  { key: 'DP', name: 'Print, phone' },
  { key: 'EP', name: 'Instrument, phone' },
  { key: 'FP', name: 'Gallery, phone' },
  { key: 'GP', name: 'Gallery black, phone' },
  { key: 'H', name: 'Safelight' },
  { key: 'HP', name: 'Safelight, phone' },
];

export const protoUi = $state({
  variant: (typeof window === 'undefined' ? null : new URL(window.location.href).searchParams.get('variant')) ?? 'B',
});
