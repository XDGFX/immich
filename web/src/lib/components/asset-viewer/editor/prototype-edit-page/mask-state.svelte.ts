// PROTOTYPE, throwaway (XDGFX/immich#22): how brushes and gradients behave in masking mode.
// Lightroom Classic's model (ADR 0003): a mask is a stack of components (brush, linear, radial),
// each adding, subtracting or intersecting, and the mask carries one set of local adjustments.
// Coordinates are fractions of the photo (x of its width, y of its height). Masks render to a
// small canvas whose alpha is the mask; CSS mask-image uses it to stand in for the engine.
// Masks keep their own undo, separate from protoEdit's history.

export type Op = 'add' | 'subtract' | 'intersect';
export type Kind = 'brush' | 'linear' | 'radial';
export type Pt = { x: number; y: number };
export type BrushName = 'paint' | 'erase';
export type BrushSettings = { size: number; feather: number; flow: number; density: number };
export type Stroke = BrushSettings & { pts: Pt[]; erase: boolean };

type Base = { id: number; op: Op; invert: boolean };
export type BrushComp = Base & { kind: 'brush'; strokes: Stroke[] };
export type LinearComp = Base & { kind: 'linear'; a: Pt; b: Pt };
export type RadialComp = Base & { kind: 'radial'; c: Pt; rx: number; ry: number; angle: number; feather: number };
export type Comp = BrushComp | LinearComp | RadialComp;

export type Mask = {
  id: number;
  name: string;
  visible: boolean;
  amount: number;
  comps: Comp[];
  adj: Record<string, number>;
  /** Its sliders have been moved. From then on, drawing into it no longer brings the overlay up. */
  developed?: boolean;
};

export type Adj = { key: string; label: string; min: number; max: number; step?: number };
/** Lightroom's local set, with its ranges. Keys reuse the global sliders' where they share a ramp. */
export const ADJ_GROUPS: { label: string; controls: Adj[] }[] = [
  {
    label: 'Light',
    controls: [
      { key: 'exposure', label: 'Exposure', min: -4, max: 4, step: 0.05 },
      { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
      { key: 'highlights', label: 'Highlights', min: -100, max: 100 },
      { key: 'shadows', label: 'Shadows', min: -100, max: 100 },
      { key: 'whites', label: 'Whites', min: -100, max: 100 },
      { key: 'blacks', label: 'Blacks', min: -100, max: 100 },
    ],
  },
  {
    label: 'Colour',
    controls: [
      { key: 'temp', label: 'Temp', min: -100, max: 100 },
      { key: 'tint', label: 'Tint', min: -100, max: 100 },
      { key: 'hue', label: 'Hue', min: -180, max: 180 },
      { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
      { key: 'colourHue', label: 'Colour', min: 0, max: 360 },
      { key: 'colourSat', label: 'Colour amount', min: 0, max: 100 },
    ],
  },
  {
    label: 'Effects',
    controls: [
      { key: 'texture', label: 'Texture', min: -100, max: 100 },
      { key: 'clarity', label: 'Clarity', min: -100, max: 100 },
      { key: 'dehaze', label: 'Dehaze', min: -100, max: 100 },
    ],
  },
  {
    label: 'Detail',
    controls: [
      { key: 'sharpen', label: 'Sharpness', min: -100, max: 100 },
      { key: 'noise', label: 'Noise', min: -100, max: 100 },
      { key: 'moire', label: 'Moiré', min: -100, max: 100 },
      { key: 'defringe', label: 'Defringe', min: -100, max: 100 },
    ],
  },
];
const ADJ_ALL = ADJ_GROUPS.flatMap((g) => g.controls);
const noAdj = () => Object.fromEntries(ADJ_ALL.map((c) => [c.key, 0]));

export const KIND_NAME: Record<Kind, string> = { brush: 'Brush', linear: 'Linear gradient', radial: 'Radial gradient' };
export const OP_NAME: Record<Op, string> = { add: 'Add', subtract: 'Subtract', intersect: 'Intersect' };
export const OVERLAY_COLOURS = ['#e0533d', '#4fbf6a', '#4f86e0', '#f2f2f2'];

/** Which layout the mask list takes: ?masks=A floating, B in the right panel, C a strip under the photo. */
export const MASK_VARIANTS = [
  { key: 'A', name: 'Floating panel' },
  { key: 'B', name: 'In the right panel' },
  { key: 'C', name: 'Strip under the photo' },
];

type Snap = { masks: Mask[]; nextId: number };

class MaskState {
  masks = $state<Mask[]>([]);
  selMask = $state<number | null>(null);
  selComp = $state<number | null>(null);
  /** The tool the next drag on the photo uses. It always works on the selected mask. */
  tool = $state<Kind | null>(null);
  /** The brush paints or erases; Alt held flips it, as in Photoshop. */
  brush = $state<BrushName>('paint');
  brushes = $state<Record<BrushName, BrushSettings>>({
    paint: { size: 30, feather: 60, flow: 100, density: 100 },
    erase: { size: 30, feather: 60, flow: 100, density: 100 },
  });
  /** Photoshop's selection modifiers while the pointer goes down: Alt subtracts, Shift+Alt intersects. */
  alt = $state(false);
  shift = $state(false);
  /**
   * Whether the selected mask's overlay is up, as Lightroom does it: up when you pick a tool on a
   * mask not yet developed, down when you put the tool down or move a slider. "Show overlay" (O)
   * shows and flips this same state. Hovering a pin or thumbnail shows a mask's overlay regardless.
   */
  overlayOn = $state(false);
  overlayColour = $state(0);
  pins = $state(true);
  hoverMask = $state<number | null>(null);
  busy = $state(false);
  nextId = 1;
  history = $state<{ label: string; snap: Snap }[]>([]);
  cursor = $state(-1);

  constructor() {
    this.commit('Open masks');
  }

  get mask() {
    return this.masks.find((m) => m.id === this.selMask) ?? null;
  }
  get comp() {
    return this.mask?.comps.find((c) => c.id === this.selComp) ?? null;
  }
  get erasing() {
    return this.tool === 'brush' && (this.brush === 'erase') !== this.alt;
  }
  get settings() {
    return this.brushes[this.erasing ? 'erase' : 'paint'];
  }
  /** What a new gradient or brush component does, from the modifiers held. */
  get op(): Op {
    return this.alt ? (this.shift ? 'intersect' : 'subtract') : 'add';
  }

  commit(label: string) {
    const snap = JSON.parse(JSON.stringify({ masks: this.masks, nextId: this.nextId })) as Snap;
    this.history = [...this.history.slice(0, this.cursor + 1), { label, snap }];
    this.cursor = this.history.length - 1;
  }
  private restore(i: number) {
    const { masks, nextId } = JSON.parse(JSON.stringify(this.history[i].snap)) as Snap;
    this.masks = masks;
    this.nextId = nextId;
    this.cursor = i;
    if (!this.mask) {
      this.selMask = masks.at(-1)?.id ?? null;
    }
    if (!this.comp) {
      this.selComp = this.mask?.comps.at(-1)?.id ?? null;
    }
  }
  undo() {
    if (this.cursor > 0) this.restore(this.cursor - 1);
  }
  redo() {
    if (this.cursor < this.history.length - 1) this.restore(this.cursor + 1);
  }

  /** Pick a tool. Picking the one already on puts it down. */
  pick(kind: Kind, brush: BrushName = 'paint') {
    if (this.tool === kind && (kind !== 'brush' || this.brush === brush)) {
      this.disarm();
      return;
    }
    this.tool = kind;
    this.overlayOn = !this.mask?.developed;
    this.brush = brush;
  }
  disarm() {
    this.tool = null;
    this.overlayOn = false;
  }

  /** Start a new, empty mask; the next drag with a tool fills it. */
  newMask() {
    const m: Mask = { id: this.nextId++, name: `Mask ${this.masks.length + 1}`, visible: true, amount: 100, comps: [], adj: noAdj() };
    m.adj.exposure = 0.5; // a visible starting point, as Lightroom's last-used settings would give
    this.masks.push(m);
    this.selMask = m.id;
    this.selComp = null;
    this.overlayOn = true;
    this.commit('New mask');
  }

  /** Add a component to the selected mask (or a new one), doing `op`. */
  place(
    comp: Omit<BrushComp, 'id' | 'op' | 'invert'> | Omit<LinearComp, 'id' | 'op' | 'invert'> | Omit<RadialComp, 'id' | 'op' | 'invert'>,
    op: Op,
  ) {
    if (!this.mask) {
      this.newMask();
    }
    const m = this.mask!;
    const c = { ...comp, id: this.nextId++, op: m.comps.length ? op : 'add', invert: false } as Comp;
    m.comps.push(c);
    this.selComp = c.id;
    return this.comp!;
  }

  select(maskId: number, compId?: number) {
    this.selMask = maskId;
    const m = this.mask!;
    this.selComp = compId ?? m.comps.at(-1)?.id ?? null;
    if (this.comp?.kind !== 'brush' && this.tool === 'brush') this.tool = null;
    this.overlayOn = this.tool !== null && !this.mask?.developed;
  }

  /** Cycle a component between add, subtract and intersect. The first always adds. */
  cycleOp(id: number) {
    const c = this.mask?.comps.find((x) => x.id === id);
    if (!c || this.mask!.comps[0] === c) return;
    c.op = c.op === 'add' ? 'subtract' : c.op === 'subtract' ? 'intersect' : 'add';
    this.commit('Change component');
  }

  deleteMask(id: number) {
    this.masks = this.masks.filter((m) => m.id !== id);
    if (this.selMask === id) {
      this.selMask = this.masks.at(-1)?.id ?? null;
      this.selComp = this.mask?.comps.at(-1)?.id ?? null;
    }
    this.commit('Delete mask');
  }
  deleteComp(id: number) {
    const m = this.mask;
    if (!m) return;
    if (m.comps.length === 1) return this.deleteMask(m.id);
    m.comps = m.comps.filter((c) => c.id !== id);
    if (m.comps[0].op !== 'add') m.comps[0].op = 'add';
    this.selComp = m.comps.at(-1)!.id;
    this.commit('Delete component');
  }
  duplicate(id: number) {
    const m = this.masks.find((x) => x.id === id);
    if (!m) return;
    const copy: Mask = JSON.parse(JSON.stringify(m));
    copy.id = this.nextId++;
    copy.name = `${m.name} copy`;
    for (const c of copy.comps) c.id = this.nextId++;
    this.masks.push(copy);
    this.select(copy.id);
    this.commit('Duplicate mask');
  }
  invertMask(id: number) {
    const m = this.masks.find((x) => x.id === id);
    if (!m) return;
    // Lightroom inverts a whole mask by inverting each component and swapping add and intersect.
    // Here: invert every component, then subtract becomes intersect and the rest add, which is
    // De Morgan for a stack of unions and differences. Close enough to judge the feel.
    for (const c of m.comps) {
      c.invert = !c.invert;
      c.op = c.op === 'subtract' ? 'intersect' : c.op === 'intersect' ? 'subtract' : c.op;
    }
    if (m.comps[0]) m.comps[0].op = 'add';
    this.commit('Invert mask');
  }
  setAdj(key: string, v: number) {
    this.develop();
    if (this.mask) this.mask.adj[key] = v;
  }
  setAmount(v: number) {
    this.develop();
    if (this.mask) this.mask.amount = v;
  }
  private develop() {
    this.overlayOn = false;
    if (this.mask) this.mask.developed = true;
  }
  resetAdj() {
    if (!this.mask) return;
    this.mask.adj = noAdj();
    this.commit('Reset mask sliders');
  }

  overlayFor(): number | null {
    if (this.hoverMask !== null) return this.hoverMask;
    return this.overlayOn ? this.selMask : null;
  }
}

export const maskState = new MaskState();
export const maskUi = $state({
  variant:
    (typeof window === 'undefined' ? null : new URL(window.location.href).searchParams.get('masks')) ?? 'A',
});

/* --- Rendering ------------------------------------------------------------------------------ */

export const MASK_W = 768;
/** Brush radius as a fraction of the photo's width, from Lightroom's 0–100 size. */
export const brushRadius = (size: number) => (size / 100) * 0.16;

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * One stroke as a smooth path: a round-capped line through the points' midpoints, so it never shows
 * dabs. Feather is a blur on that line, drawn as the shadow of a copy off the canvas, which every
 * browser supports (unlike a 2D context's `filter`). Flow and density set how much it lays down.
 */
function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, w: number, h: number) {
  const tmp = canvas(w, h);
  const t = tmp.getContext('2d')!;
  const r = brushRadius(s.size) * w;
  const f = Math.min(0.95, s.feather / 100);
  const core = r * (1 - f);
  const pts = s.pts.map((p) => ({ x: p.x * w, y: p.y * h }));
  if (!pts.length) return;
  const off = f > 0 ? w * 3 : 0;
  t.translate(-off, 0);
  t.beginPath();
  t.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 1) {
    t.lineTo(pts[0].x + 0.01, pts[0].y);
  } else {
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2;
      const my = (pts[i].y + pts[i + 1].y) / 2;
      t.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    t.lineTo(pts.at(-1)!.x, pts.at(-1)!.y);
  }
  t.lineCap = 'round';
  t.lineJoin = 'round';
  t.strokeStyle = '#fff';
  // The blur spreads the edge both ways, so the line sits midway between the hard core and the rim.
  t.lineWidth = core + r;
  if (off) {
    t.shadowColor = '#fff';
    t.shadowBlur = (r - core) / 2;
    t.shadowOffsetX = off;
  }
  t.stroke();
  ctx.save();
  ctx.globalAlpha = (s.flow / 100) * (s.density / 100);
  ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
  ctx.drawImage(tmp, 0, 0);
  ctx.restore();
}

function drawComp(c: Comp, w: number, h: number) {
  const cv = canvas(w, h);
  const ctx = cv.getContext('2d')!;
  if (c.kind === 'brush') {
    for (const s of c.strokes) drawStroke(ctx, s, w, h);
  } else if (c.kind === 'linear') {
    // Full effect from a to b's start line, fading to none at b, as Lightroom's three lines show.
    const g = ctx.createLinearGradient(c.a.x * w, c.a.y * h, c.b.x * w, c.b.y * h);
    g.addColorStop(0, '#fff');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.save();
    ctx.translate(c.c.x * w, c.c.y * h);
    ctx.rotate(c.angle);
    ctx.scale(Math.max(1, c.rx * w), Math.max(1, c.ry * h));
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, '#fff');
    g.addColorStop(Math.max(0, Math.min(0.999, 1 - c.feather / 100)), '#fff');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  if (c.invert) {
    const inv = canvas(w, h);
    const ictx = inv.getContext('2d')!;
    ictx.fillStyle = '#fff';
    ictx.fillRect(0, 0, w, h);
    ictx.globalCompositeOperation = 'destination-out';
    ictx.drawImage(cv, 0, 0);
    return inv;
  }
  return cv;
}

/** The mask as a canvas: white, with the mask in its alpha. */
function renderMask(m: Mask, aspect: number): HTMLCanvasElement {
  const w = MASK_W;
  const h = Math.max(1, Math.round(MASK_W / aspect));
  const out = canvas(w, h);
  const ctx = out.getContext('2d')!;
  m.comps.forEach((c, i) => {
    const op = i === 0 ? 'add' : c.op;
    ctx.globalCompositeOperation = op === 'add' ? 'source-over' : op === 'subtract' ? 'destination-out' : 'destination-in';
    ctx.drawImage(drawComp(c, w, h), 0, 0);
  });
  return out;
}

/** A CSS filter standing in for the mask's local adjustments, scaled by its amount. */
export function localFilter(m: Mask): string {
  const k = m.amount / 100;
  const a = (key: string) => (m.adj[key] ?? 0) * k;
  const bright =
    Math.pow(2, a('exposure') * 0.55) *
    (1 + (a('highlights') * 0.12 + a('whites') * 0.1 + a('shadows') * 0.12 + a('blacks') * 0.08) / 100);
  const contrast = 1 + (a('contrast') / 200 + a('clarity') / 400 + a('texture') / 600 + a('dehaze') / 300);
  const sat = Math.max(0, 1 + a('saturation') / 100 + a('dehaze') / 400);
  return `brightness(${bright.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${sat.toFixed(3)}) hue-rotate(${a('hue').toFixed(1)}deg)`;
}

/** Colour washes for temp, tint and Lightroom's colour swatch, as [css colour, opacity] pairs. */
export function localWashes(m: Mask): { colour: string; opacity: number; blend: string }[] {
  const k = m.amount / 100;
  const a = (key: string) => (m.adj[key] ?? 0) * k;
  const out = [];
  if (a('temp')) out.push({ colour: a('temp') > 0 ? '#ff9a3c' : '#3c7dff', opacity: Math.abs(a('temp')) / 220, blend: 'soft-light' });
  if (a('tint')) out.push({ colour: a('tint') > 0 ? '#e040d0' : '#40e060', opacity: Math.abs(a('tint')) / 260, blend: 'soft-light' });
  if (a('colourSat')) out.push({ colour: `hsl(${m.adj.colourHue} 80% 50%)`, opacity: a('colourSat') / 180, blend: 'color' });
  return out;
}

/** Where a component's pin sits. */
export function pinOf(c: Comp): Pt {
  if (c.kind === 'linear') return { x: (c.a.x + c.b.x) / 2, y: (c.a.y + c.b.y) / 2 };
  if (c.kind === 'radial') return c.c;
  return c.strokes[0]?.pts[0] ?? { x: 0.5, y: 0.5 };
}

// Render each mask once per change of its shape; the stage and the list's thumbnails share it.
// Drawn straight to canvases, never through an image URL, so nothing waits on a decode and flickers.
const cache = new Map<number, { key: string; cv: HTMLCanvasElement }>();
export function maskCanvas(m: Mask, aspect: number) {
  const key = JSON.stringify(m.comps) + aspect;
  const hit = cache.get(m.id);
  if (hit?.key === key) return hit.cv;
  const cv = renderMask(m, aspect || 1.5);
  cache.set(m.id, { key, cv });
  return cv;
}

/**
 * Paint one mask onto a visible canvas, sized to it.
 * - layer: the photo with the mask's colour washes, cut out by the mask (CSS filters do the rest)
 * - overlay: the mask in a flat colour
 * - thumb: the mask in white on black, for the list
 */
export function paintMask(
  target: HTMLCanvasElement,
  m: Mask,
  aspect: number,
  how: { kind: 'layer'; photo: HTMLImageElement } | { kind: 'overlay'; colour: string } | { kind: 'thumb' },
) {
  const w = target.width;
  const h = target.height;
  const ctx = target.getContext('2d')!;
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, w, h);
  const mask = maskCanvas(m, aspect);
  if (how.kind === 'thumb') {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(mask, 0, 0, w, h);
    return;
  }
  if (how.kind === 'overlay') {
    ctx.drawImage(mask, 0, 0, w, h);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = how.colour;
    ctx.fillRect(0, 0, w, h);
    return;
  }
  ctx.drawImage(how.photo, 0, 0, w, h);
  for (const wash of localWashes(m)) {
    ctx.globalCompositeOperation = wash.blend as GlobalCompositeOperation;
    ctx.globalAlpha = wash.opacity;
    ctx.fillStyle = wash.colour;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(mask, 0, 0, w, h);
}

// A hot swap of this module would leave components holding the old singleton, so reload instead.
if (import.meta.hot) {
  import.meta.hot.accept(() => window.location.reload());
}
