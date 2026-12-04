// PROTOTYPE, throwaway (XDGFX/immich#22): how brushes and gradients behave in masking mode.
// Lightroom Classic's model (ADR 0003): a mask is a stack of components (brush, linear, radial),
// each adding, subtracting or intersecting, and the mask carries one set of local adjustments.
// Coordinates are fractions of the photo (x of its width, y of its height). Masks render to a
// small canvas whose alpha is the mask; CSS mask-image uses it to stand in for the engine.
// Masks keep their own undo, separate from protoEdit's history.

export type Op = 'add' | 'subtract' | 'intersect';
export type Kind = 'brush' | 'linear' | 'radial';
export type Pt = { x: number; y: number };
export type BrushName = 'A' | 'B' | 'erase';
export type BrushSettings = { size: number; feather: number; flow: number; density: number };
export type Stroke = BrushSettings & { pts: Pt[]; erase: boolean };

type Base = { id: number; op: Op; invert: boolean };
export type BrushComp = Base & { kind: 'brush'; strokes: Stroke[] };
export type LinearComp = Base & { kind: 'linear'; a: Pt; b: Pt };
export type RadialComp = Base & { kind: 'radial'; c: Pt; rx: number; ry: number; angle: number; feather: number };
export type Comp = BrushComp | LinearComp | RadialComp;

export type Mask = { id: number; name: string; visible: boolean; amount: number; comps: Comp[]; adj: Record<string, number> };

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
  /** The tool the next drag on the photo uses. A brush stays armed; a gradient disarms once drawn. */
  tool = $state<Kind | null>(null);
  /** What that tool's component does: start a new mask, or join the selected one. */
  pendingOp = $state<Op | 'new' | null>(null);
  brush = $state<BrushName>('A');
  brushes = $state<Record<BrushName, BrushSettings>>({
    A: { size: 30, feather: 60, flow: 60, density: 100 },
    B: { size: 12, feather: 20, flow: 100, density: 100 },
    erase: { size: 30, feather: 60, flow: 100, density: 100 },
  });
  /** Alt held while painting erases, as in Lightroom. */
  altErase = $state(false);
  /** Lightroom's "Show overlay" (O). Shift+O cycles its colour. */
  showOverlay = $state(true);
  overlayColour = $state(0);
  /** Lightroom hides the overlay once you move a slider, and brings it back when you draw or pick a mask. */
  overlayAwake = $state(true);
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
  get settings() {
    return this.brushes[this.altErase ? 'erase' : this.brush];
  }
  get erasing() {
    return this.altErase || this.brush === 'erase';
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

  /** Arm a tool. 'new' starts a mask with it; add, subtract and intersect join the selected mask. */
  arm(kind: Kind, op: Op | 'new' | null = 'new') {
    this.tool = kind;
    this.overlayAwake = true;
    this.pendingOp = op === null || op === 'new' || this.mask ? op : 'new';
    if (kind === 'brush' && this.brush === 'erase') this.brush = 'A';
  }
  disarm() {
    this.tool = null;
  }

  /** Make the component the armed tool draws into, creating its mask if need be. */
  place(comp: Omit<BrushComp, 'id' | 'op' | 'invert'> | Omit<LinearComp, 'id' | 'op' | 'invert'> | Omit<RadialComp, 'id' | 'op' | 'invert'>) {
    const op: Op = this.pendingOp === 'new' || this.pendingOp === null ? 'add' : this.pendingOp;
    const c = { ...comp, id: this.nextId++, op, invert: false } as Comp;
    if (this.pendingOp === 'new' || !this.mask) {
      const m: Mask = { id: this.nextId++, name: `Mask ${this.masks.length + 1}`, visible: true, amount: 100, comps: [c], adj: noAdj() };
      m.adj.exposure = 0.5; // a visible starting point, as Lightroom's last-used settings would give
      this.masks.push(m);
      this.selMask = m.id;
    } else {
      this.mask.comps.push(c);
    }
    this.selComp = c.id;
    this.pendingOp = null;
    return this.comp!;
  }

  select(maskId: number, compId?: number) {
    this.selMask = maskId;
    const m = this.mask!;
    this.selComp = compId ?? m.comps.at(-1)?.id ?? null;
    this.overlayAwake = true;
    this.pendingOp = null;
    this.tool = this.comp?.kind === 'brush' ? 'brush' : null;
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
    m.comps[0].op = 'add';
    this.commit('Invert mask');
  }
  setAdj(key: string, v: number) {
    this.overlayAwake = false;
    if (this.mask) this.mask.adj[key] = v;
  }
  resetAdj() {
    if (!this.mask) return;
    this.mask.adj = noAdj();
    this.commit('Reset mask sliders');
  }

  overlayFor(): number | null {
    if (this.hoverMask !== null) return this.hoverMask;
    if (!this.showOverlay || !this.overlayAwake) return null;
    return this.selMask;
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

function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, w: number, h: number) {
  const tmp = canvas(w, h);
  const t = tmp.getContext('2d')!;
  const r = brushRadius(s.size) * w;
  const hard = Math.max(0, Math.min(0.999, 1 - s.feather / 100));
  const a = s.flow / 100;
  const dab = (x: number, y: number) => {
    const g = t.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(hard, `rgba(255,255,255,${a})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    t.fillStyle = g;
    t.beginPath();
    t.arc(x, y, r, 0, Math.PI * 2);
    t.fill();
  };
  const step = Math.max(1, r * 0.25);
  let prev: Pt | null = null;
  for (const p of s.pts) {
    const x = p.x * w;
    const y = p.y * h;
    if (!prev) {
      dab(x, y);
    } else {
      const px = prev.x * w;
      const py = prev.y * h;
      const d = Math.hypot(x - px, y - py);
      for (let i = step; i <= d; i += step) dab(px + ((x - px) * i) / d, py + ((y - py) * i) / d);
      if (d < step) continue;
    }
    prev = p;
  }
  ctx.save();
  ctx.globalAlpha = s.density / 100;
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
