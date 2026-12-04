// PROTOTYPE, throwaway: answers "What does the edit page look like?" (XDGFX/immich#9).
// Fake edit state shared by the round-2 variants. CSS filters stand in for the
// Fotufilm render; nothing is saved.
import { describePreset, uniqueName } from './preset-naming.ts';

export type Control = { key: string; label: string; min: number; max: number; step?: number };
export type Group = { key: string; label: string; controls: Control[] };

/** `id` is Fotufilm's stock id (its profile's file name); canister photos are keyed by it. `kind`
 *  drives the CSS stand-in's look; `group` is how the film browser sorts and filters. */
export type FilmStock = {
  id: string;
  name: string;
  iso: number;
  kind: 'colour' | 'slide' | 'mono' | 'tungsten';
  group: FilmGroup;
  code: string;
};
export type FilmGroup = 'Colour negative' | 'Slide' | 'Black & white' | 'Cinema' | 'Instant' | 'Creative';
export const FILM_GROUPS: FilmGroup[] = ['Colour negative', 'Slide', 'Black & white', 'Cinema', 'Instant', 'Creative'];

// Fotufilm's 47 runtime stocks (licenses/FILM-PROFILES.txt), by the film each one emulates.
const STOCKS: [id: string, name: string, kind: FilmStock['kind'], group: FilmGroup][] = [
  ['portra400', 'Portra 400', 'colour', 'Colour negative'],
  ['ektar100', 'Ektar 100', 'colour', 'Colour negative'],
  ['gold200', 'Gold 200', 'colour', 'Colour negative'],
  ['ultramax400', 'UltraMax 400', 'colour', 'Colour negative'],
  ['kodacolor100', 'Kodacolor 100', 'colour', 'Colour negative'],
  ['aerocolor2460', 'Aerocolor 2460', 'colour', 'Colour negative'],
  ['pro160ns', 'Pro 160NS', 'colour', 'Colour negative'],
  ['pro400h', 'Pro 400H', 'colour', 'Colour negative'],
  ['superia200', 'Superia 200', 'colour', 'Colour negative'],
  ['superia400', 'Superia 400', 'colour', 'Colour negative'],
  ['c200', 'C200', 'colour', 'Colour negative'],
  ['reala100', 'Reala 100', 'colour', 'Colour negative'],
  ['lomocolor100', 'Lomography Color 100', 'colour', 'Colour negative'],
  ['phoenix200', 'Phoenix 200', 'colour', 'Colour negative'],
  ['velvia50', 'Velvia 50', 'slide', 'Slide'],
  ['provia100f', 'Provia 100F', 'slide', 'Slide'],
  ['astia100f', 'Astia 100F', 'slide', 'Slide'],
  ['f64d', 'Fujichrome 64D', 'slide', 'Slide'],
  ['ektachromee100', 'Ektachrome E100', 'slide', 'Slide'],
  ['kodachrome25', 'Kodachrome 25', 'slide', 'Slide'],
  ['kodachrome64', 'Kodachrome 64', 'slide', 'Slide'],
  ['kodachrome200', 'Kodachrome 200', 'slide', 'Slide'],
  ['agfachrome50', 'Agfachrome 50', 'slide', 'Slide'],
  ['agfachrome100', 'Agfachrome 100', 'slide', 'Slide'],
  ['agfachrome200', 'Agfachrome 200', 'slide', 'Slide'],
  ['trix400', 'Tri-X 400', 'mono', 'Black & white'],
  ['tmax100', 'T-Max 100', 'mono', 'Black & white'],
  ['hp5plus400', 'HP5 Plus 400', 'mono', 'Black & white'],
  ['fp4plus125', 'FP4 Plus 125', 'mono', 'Black & white'],
  ['delta3200', 'Delta 3200', 'mono', 'Black & white'],
  ['acros100', 'Acros 100', 'mono', 'Black & white'],
  ['cinestill800t', 'CineStill 800T', 'tungsten', 'Cinema'],
  ['cinestill400d', 'CineStill 400D', 'colour', 'Cinema'],
  ['vision250d', 'Vision3 250D', 'colour', 'Cinema'],
  ['vision500t', 'Vision3 500T', 'tungsten', 'Cinema'],
  ['eterna500', 'Eterna 500', 'colour', 'Cinema'],
  ['eternavivid500', 'Eterna Vivid 500', 'colour', 'Cinema'],
  ['reala500d', 'Reala 500D', 'colour', 'Cinema'],
  ['verita200d', 'Verita 200D', 'colour', 'Cinema'],
  ['doublex5222', 'Double-X 5222', 'mono', 'Cinema'],
  ['instaxmini', 'Instax Mini', 'colour', 'Instant'],
  ['instaxwide', 'Instax Wide', 'colour', 'Instant'],
  ['aerochrome1443', 'Aerochrome 1443', 'colour', 'Creative'],
  ['infraredcolor', 'Infrared Colour', 'colour', 'Creative'],
  ['lomochromepurple', 'LomoChrome Purple', 'colour', 'Creative'],
  ['lomochrometurquoise', 'LomoChrome Turquoise', 'colour', 'Creative'],
  ['lomochromemetropolis', 'LomoChrome Metropolis', 'colour', 'Creative'],
];

/** Who makes each stock, for the film browser's sections. */
export const FILM_BRANDS = [
  'Kodak',
  'Fujifilm',
  'Ilford',
  'Harman',
  'CineStill',
  'Agfa',
  'Lomography',
  'Other',
] as const;
export type FilmBrand = (typeof FILM_BRANDS)[number];
const BRAND_OF: Record<string, FilmBrand> = Object.fromEntries(
  (
    [
      [
        'Kodak',
        'portra400 ektar100 gold200 ultramax400 kodacolor100 aerocolor2460 ektachromee100 kodachrome25 kodachrome64 kodachrome200 trix400 tmax100 vision250d vision500t doublex5222 aerochrome1443',
      ],
      [
        'Fujifilm',
        'pro160ns pro400h superia200 superia400 c200 reala100 velvia50 provia100f astia100f f64d acros100 eterna500 eternavivid500 reala500d instaxmini instaxwide',
      ],
      ['Ilford', 'hp5plus400 fp4plus125 delta3200'],
      ['Harman', 'phoenix200'],
      ['CineStill', 'cinestill800t cinestill400d'],
      ['Agfa', 'agfachrome50 agfachrome100 agfachrome200'],
      ['Lomography', 'lomocolor100 lomochromepurple lomochrometurquoise lomochromemetropolis'],
    ] as [FilmBrand, string][]
  ).flatMap(([brand, ids]) => ids.split(' ').map((id) => [id, brand])),
);
export const brandOf = (f: FilmStock): FilmBrand => BRAND_OF[f.id] ?? 'Other';
/** The stock's name without its maker, for use under the maker's heading. */
export const shortName = (f: FilmStock) => f.name.replace(/^(CineStill|Lomography)\s+/, '');

export const FILMS: FilmStock[] = [
  { id: 'none', name: 'None', iso: 0, kind: 'colour', group: 'Colour negative', code: '—' },
  ...STOCKS.map(([id, name, kind, group]) => {
    const iso = Number(name.match(/(\d+)\w?$/)?.[1] ?? 0);
    return { id, name, iso, kind, group, code: name };
  }),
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

/** A preset as saved: only what it sets. Its name, section and description are worked out (preset-naming). */
type SavedPreset = { apply: Record<string, number>; film?: string; partial?: boolean };

export type Preset = SavedPreset & {
  /** "Overcast Portra 400": the mood, then the film. Unique; also the preset's key. */
  name: string;
  mood: string;
  /** The film's short name, or empty for a partial preset. */
  filmLabel: string;
  /** Where it sorts: the film's kind, or "Adjustments" for a partial preset. */
  section: string;
  detail: string[];
};

const SAVED: SavedPreset[] = [
  { film: 'Portra 400', apply: { temp: 12, highlights: -25, shadows: 18, grain: 22, halation: 15 } },
  { film: 'Ektar 100', apply: { temp: 18, highlights: -15, shadows: 20, contrast: -10 } },
  { film: 'Tri-X 400', apply: { contrast: 35, blacks: -20, grain: 45 } },
  { film: 'Velvia 50', apply: { contrast: 15, vibrance: 20 } },
  { film: 'CineStill 800T', apply: { temp: -25, halation: 60 } },
  { apply: { shadows: 40, blacks: 10 }, partial: true },
  { apply: { gradeShadowHue: 200, gradeShadowAmt: 25, gradeHighHue: 40, gradeHighAmt: 15 }, partial: true },
];

/** Names a set of settings the way a saved preset is named, avoiding the names in `taken`. */
export function namePreset(saved: SavedPreset, taken: Preset[] = []): Preset {
  const { mood, detail } = describePreset(saved.apply, saved.partial);
  const film = FILMS.find((f) => f.name === saved.film && f.id !== 'none');
  const filmLabel = film ? shortName(film) : '';
  const base = filmLabel ? `${mood} ${filmLabel}` : mood;
  // On a clash, add what tells this one apart from the preset it clashes with ("…, warm") rather
  // than a bare numeral; a numeral only when nothing does.
  const twin = taken.find((t) => t.name === base);
  const extra = twin && detail.find((d) => !twin.detail.includes(d) && d !== mood.toLowerCase());
  const names = taken.map((t) => t.name);
  return {
    ...saved,
    name: uniqueName(extra ? `${base}, ${extra}` : base, names),
    mood,
    filmLabel,
    section: saved.partial ? 'Adjustments' : (film?.group ?? 'No film'),
    detail: film ? [film.name, ...detail] : detail,
  };
}

export const PRESETS: Preset[] = SAVED.reduce<Preset[]>((all, p) => [...all, namePreset(p, all)], []);

/** Presets grouped by their film's kind, in the film browser's order, then the partial ones. */
export const PRESET_SECTIONS = [...FILM_GROUPS, 'No film', 'Adjustments']
  .map((title) => ({ title, items: PRESETS.filter((p) => p.section === title) }))
  .filter((s) => s.items.length);

export const DEFAULT_PRESET = PRESETS[0].name;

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
  /** Crop: keep the photo filling the frame while rotating (see `cover`). */
  constrainCrop = $state(true);
  /** Width ÷ height of the photo being edited, read when its preview loads. */
  imageAspect = $state(1.5);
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

  /** What "Save as preset" would call the current edit: everything that differs from the defaults. */
  suggestedPreset(): Preset {
    const apply = Object.fromEntries(Object.entries(this.current.values).filter(([k, x]) => x !== defaultOf(k)));
    return namePreset({ apply, film: this.current.film }, PRESETS);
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
    return `rotate(${snap.values.angle}deg) scale(${this.cover(snap.values.angle) + snap.values.distortion / 1000})`;
  }

  /** With "keep photo in frame" on, the smallest zoom at which a rotated photo still covers its own
   *  frame: cos θ + max(W/H, H/W)·sin θ. It is derived from the angle, never stored, so straightening
   *  back zooms back out by itself. Off, the photo rotates freely and its corners show. */
  cover(angle: number) {
    if (!this.constrainCrop) {
      return 1;
    }
    const t = (Math.abs(angle) * Math.PI) / 180;
    const a = this.imageAspect;
    return Math.cos(t) + Math.max(a, 1 / a) * Math.sin(t);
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
