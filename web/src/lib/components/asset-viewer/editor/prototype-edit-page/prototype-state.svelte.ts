// PROTOTYPE, throwaway: answers "What does the edit page look like?" (XDGFX/immich#9).
// Fake edit state shared by the three layout variants. CSS filters stand in for the
// Fotufilm render; nothing is saved.

export type Control = { key: string; label: string; min: number; max: number; step?: number };
export type Group = { key: string; label: string; controls: Control[] };

export const FILMS = [
  'None',
  'Colour negative 400',
  'Colour negative 100 (fine grain)',
  'Consumer colour 200',
  'Slide 50',
  'Tungsten 800',
  'B&W 400',
  'B&W 3200 (pushed)',
];

export const GROUPS: Group[] = [
  {
    key: 'film',
    label: 'Film',
    controls: [
      { key: 'filmStrength', label: 'Strength', min: 0, max: 100 },
      { key: 'grain', label: 'Grain', min: 0, max: 100 },
      { key: 'halation', label: 'Halation', min: 0, max: 100 },
      { key: 'push', label: 'Push / pull', min: -2, max: 2, step: 0.1 },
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
      { key: 'hueRed', label: 'Red hue', min: -100, max: 100 },
      { key: 'satOrange', label: 'Orange saturation', min: -100, max: 100 },
      { key: 'lumBlue', label: 'Blue luminance', min: -100, max: 100 },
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
    key: 'crop',
    label: 'Crop & lens',
    controls: [
      { key: 'angle', label: 'Straighten', min: -45, max: 45, step: 0.1 },
      { key: 'distortion', label: 'Distortion', min: -100, max: 100 },
      { key: 'vignette', label: 'Lens vignetting', min: -100, max: 100 },
    ],
  },
];

export type Mask = { id: number; kind: 'Brush' | 'Linear gradient' | 'Radial gradient'; name: string; exposure: number };

export type Snapshot = { values: Record<string, number>; film: string; masks: Mask[] };

const defaults = (): Snapshot => ({
  values: Object.fromEntries(GROUPS.flatMap((g) => g.controls.map((c) => [c.key, c.key === 'filmStrength' ? 100 : 0]))),
  film: 'None',
  masks: [],
});

export const PRESETS: { name: string; group: string; apply: Partial<Snapshot['values']>; film?: string }[] = [
  { name: 'Warm negative', group: 'Mine', film: 'Colour negative 400', apply: { temp: 20, grain: 30, halation: 20 } },
  { name: 'Contrasty mono', group: 'Mine', film: 'B&W 400', apply: { contrast: 35, blacks: -20, grain: 45 } },
  { name: 'Soft daylight', group: 'Mine', film: 'Colour negative 100 (fine grain)', apply: { highlights: -40, shadows: 30 } },
  { name: 'Lift shadows', group: 'Partial', apply: { shadows: 40, blacks: 10 } },
  { name: 'Night tungsten', group: 'Partial', film: 'Tungsten 800', apply: { temp: -25, halation: 60 } },
];

class PrototypeEdit {
  current = $state<Snapshot>(defaults());
  history = $state<{ label: string; snap: Snapshot }[]>([{ label: 'Opened (Lightroom edit)', snap: defaults() }]);
  cursor = $state(0);
  showBefore = $state(false);
  copied = $state<Snapshot | null>(null);
  nextMaskId = 1;

  private commit(label: string) {
    this.history = [...this.history.slice(0, this.cursor + 1), { label, snap: $state.snapshot(this.current) as Snapshot }];
    this.cursor = this.history.length - 1;
  }

  /** Live slider move: no history entry. */
  set(key: string, value: number) {
    this.current.values[key] = value;
  }

  /** Slider released: one history entry. */
  done(key: string) {
    this.commit(`${this.labelOf(key)} ${this.fmt(this.current.values[key])}`);
  }

  labelOf(key: string) {
    return GROUPS.flatMap((g) => g.controls).find((c) => c.key === key)?.label ?? key;
  }

  fmt(v: number) {
    return (v > 0 ? '+' : '') + (Math.round(v * 100) / 100).toString();
  }

  setFilm(film: string) {
    this.current.film = film;
    this.commit(`Film: ${film}`);
  }

  reset(key: string) {
    this.current.values[key] = key === 'filmStrength' ? 100 : 0;
    this.commit(`Reset ${this.labelOf(key)}`);
  }

  applyPreset(name: string) {
    const p = PRESETS.find((x) => x.name === name)!;
    Object.assign(this.current.values, p.apply);
    if (p.film) {
      this.current.film = p.film;
    }
    this.commit(`Preset: ${name}`);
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
      this.cursor--;
      this.current = structuredClone($state.snapshot(this.history[this.cursor].snap)) as Snapshot;
    }
  }

  redo() {
    if (this.cursor < this.history.length - 1) {
      this.cursor++;
      this.current = structuredClone($state.snapshot(this.history[this.cursor].snap)) as Snapshot;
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
    this.copied = $state.snapshot(this.current) as Snapshot;
  }

  /** CSS stand-in for the render. */
  filter(snap: Snapshot = this.current, honourBefore = true) {
    if (honourBefore && this.showBefore) {
      return 'none';
    }
    const v = snap.values;
    const s = v.filmStrength / 100;
    const mono = snap.film.startsWith('B&W') ? s : 0;
    const filmWarm = snap.film.includes('negative') || snap.film.includes('Consumer') ? 0.15 * s : 0;
    const filmCool = snap.film.includes('Tungsten') ? 25 * s : 0;
    const filmPop = snap.film.includes('Slide') ? 0.3 * s : 0;
    const maskExp = snap.masks.reduce((a, m) => a + m.exposure * 0.3, 0);
    return [
      `brightness(${Math.pow(2, (v.exposure + v.push + maskExp) * 0.5) * (1 + (v.shadows - v.highlights) / 600)})`,
      `contrast(${1 + v.contrast / 150 + (v.whites - v.blacks) / 400 + filmPop})`,
      `saturate(${Math.max(0, 1 + (v.saturation + v.vibrance * 0.5 + v.satOrange * 0.2) / 100 + filmPop)})`,
      `sepia(${Math.max(0, v.temp) / 200 + filmWarm})`,
      `hue-rotate(${v.tint * 0.3 + v.hueRed * 0.1 - Math.min(0, v.temp) * 0.4 + filmCool}deg)`,
      `grayscale(${mono})`,
      `blur(${v.noise / 200}px)`,
    ].join(' ');
  }

  transform(snap: Snapshot = this.current) {
    return this.showBefore ? 'none' : `rotate(${snap.values.angle}deg) scale(${1 + Math.abs(snap.values.angle) / 60 + snap.values.distortion / 1000})`;
  }

  vignette(snap: Snapshot = this.current) {
    const v = this.showBefore ? 0 : -snap.values.vignette;
    return v === 0 ? 'none' : `radial-gradient(ellipse at center, transparent 45%, rgba(${v > 0 ? '0,0,0' : '255,255,255'},${Math.abs(v) / 140}) 100%)`;
  }

  grain(snap: Snapshot = this.current) {
    return this.showBefore ? 0 : snap.values.grain / 250;
  }

  changedCount(group: Group) {
    return group.controls.filter((c) => this.current.values[c.key] !== (c.key === 'filmStrength' ? 100 : 0)).length;
  }

  resetSession() {
    this.current = defaults();
    this.history = [{ label: 'Opened (Lightroom edit)', snap: defaults() }];
    this.cursor = 0;
    this.showBefore = false;
  }
}

export const protoEdit = new PrototypeEdit();

export const VARIANTS = [
  { key: '0', name: "Immich's current editor" },
  { key: 'A', name: 'Lightroom column' },
  { key: 'B', name: 'Film first, one tool at a time' },
  { key: 'C', name: 'Pipeline stack + inspector' },
];

export const protoUi = $state({
  variant: (typeof window === 'undefined' ? null : new URL(window.location.href).searchParams.get('variant')) ?? 'A',
});
