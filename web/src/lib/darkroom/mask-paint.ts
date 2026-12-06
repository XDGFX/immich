// Immich fork: a mask drawn in the browser, for the overlay and the list's thumbnails. It follows
// the edit model's maskWeight (the engine renders that exactly): components are composited as the
// model combines them, and a stroke is one path, never dabs. Two things are approximate here: a
// feathered edge is a few rings, and a density below 100 is taken as a lower flow.
import { viewFor, type MaskView } from '#lib/darkroom/mask-view.ts';
import { brushRadius, type CropGeometry, type Mask, type MaskComp, type Pt, type Stroke } from '@immich/edit-model';

/** The mask raster's longer edge: enough for an overlay scaled to the screen. */
export const MASK_RASTER = 768;
const RINGS = 8;
const FAR = 1e5;

const smoothstep = (t: number) => t * t * (3 - 2 * t);
/** The model's fall-off from 1 (at 0) to 0 (at 1). */
const falloff = (t: number) => 1 - smoothstep(Math.min(1, Math.max(0, t)));

const blank = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

/** The view of a frame of this shape at the raster's size. */
export const rasterView = (crop: CropGeometry, aspect: number): MaskView => {
  const ratio = aspect > 0 && Number.isFinite(aspect) ? aspect : 1.5;
  return viewFor(
    crop,
    ratio >= 1
      ? { width: MASK_RASTER, height: Math.max(1, Math.round(MASK_RASTER / ratio)) }
      : { width: Math.max(1, Math.round(MASK_RASTER * ratio)), height: MASK_RASTER },
  );
};

/** The stroke's path, as the model's strokePath: curves through the midpoints, ending on the last point. */
const tracePath = (context: CanvasRenderingContext2D, pts: Pt[]) => {
  context.beginPath();
  context.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 1) {
    context.lineTo(pts[0].x + 0.01, pts[0].y);
    return;
  }
  if (pts.length === 2) {
    context.lineTo(pts[1].x, pts[1].y);
    return;
  }
  for (let index = 1; index < pts.length - 1; index++) {
    const control = pts[index];
    const next = pts[index + 1];
    const end = index === pts.length - 2 ? next : { x: (control.x + next.x) / 2, y: (control.y + next.y) / 2 };
    context.quadraticCurveTo(control.x, control.y, end.x, end.y);
  }
};

const drawStroke = (target: CanvasRenderingContext2D, stroke: Stroke, view: MaskView) => {
  if (stroke.pts.length === 0) {
    return;
  }
  const layer = blank(view.width, view.height);
  const context = layer.getContext('2d')!;
  context.setTransform(...view.matrix);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = '#fff';
  const radius = brushRadius(stroke.size) * Math.max(view.photo.width, view.photo.height);
  const core = radius * (1 - stroke.feather / 100);
  tracePath(
    context,
    stroke.pts.map((point) => ({ x: point.x * view.photo.width, y: point.y * view.photo.height })),
  );
  // Rings from the rim inwards, each topping the alpha up to the fall-off at its middle.
  let laid = 0;
  for (let ring = 0; ring < RINGS && core < radius; ring++) {
    const wanted = falloff(1 - (ring + 0.5) / RINGS);
    context.globalAlpha = laid >= 1 ? 1 : Math.min(1, Math.max(0, 1 - (1 - wanted) / (1 - laid)));
    context.lineWidth = 2 * (radius - ((radius - core) * ring) / RINGS);
    context.stroke();
    laid = wanted;
  }
  if (core > 0) {
    context.globalAlpha = 1;
    context.lineWidth = 2 * core;
    context.stroke();
  }
  target.save();
  target.globalAlpha = (stroke.flow / 100) * (stroke.density / 100);
  target.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over';
  target.drawImage(layer, 0, 0);
  target.restore();
};

/** A brush with all but its last stroke drawn, kept so a stroke in progress redraws only itself. */
const brushCache = new Map<string, { key: string; canvas: HTMLCanvasElement }>();

const drawBrush = (comp: Extract<MaskComp, { kind: 'brush' }>, view: MaskView) => {
  const settled = comp.strokes.slice(0, -1);
  const key = JSON.stringify([settled, view.matrix, view.width, view.height]);
  let base = brushCache.get(comp.id);
  if (base?.key !== key) {
    const canvas = blank(view.width, view.height);
    const context = canvas.getContext('2d')!;
    for (const stroke of settled) {
      drawStroke(context, stroke, view);
    }
    base = { key, canvas };
    brushCache.set(comp.id, base);
  }
  const canvas = blank(view.width, view.height);
  const context = canvas.getContext('2d')!;
  context.drawImage(base.canvas, 0, 0);
  const last = comp.strokes.at(-1);
  if (last) {
    drawStroke(context, last, view);
  }
  return canvas;
};

const drawComp = (comp: MaskComp, view: MaskView) => {
  if (comp.kind === 'brush') {
    return drawBrush(comp, view);
  }
  const canvas = blank(view.width, view.height);
  const context = canvas.getContext('2d')!;
  context.setTransform(...view.matrix);
  const { width, height } = view.photo;
  if (comp.kind === 'linear') {
    const gradient = context.createLinearGradient(
      comp.a.x * width,
      comp.a.y * height,
      comp.b.x * width,
      comp.b.y * height,
    );
    for (let stop = 0; stop <= RINGS; stop++) {
      gradient.addColorStop(stop / RINGS, `rgba(255,255,255,${falloff(stop / RINGS)})`);
    }
    context.fillStyle = gradient;
    context.fillRect(-FAR, -FAR, 2 * FAR, 2 * FAR);
  } else if (comp.rx > 0 && comp.ry > 0) {
    context.translate(comp.c.x * width, comp.c.y * height);
    context.rotate((comp.angle * Math.PI) / 180);
    context.scale(comp.rx * width, comp.ry * height);
    const core = Math.min(0.999, 1 - comp.feather / 100);
    const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, '#fff');
    for (let stop = 0; stop <= RINGS; stop++) {
      gradient.addColorStop(core + ((1 - core) * stop) / RINGS, `rgba(255,255,255,${falloff(stop / RINGS)})`);
    }
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(0, 0, 1, 0, Math.PI * 2);
    context.fill();
  }
  return canvas;
};

const inverted = (canvas: HTMLCanvasElement) => {
  const out = blank(canvas.width, canvas.height);
  const context = out.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, out.width, out.height);
  context.globalCompositeOperation = 'destination-out';
  context.drawImage(canvas, 0, 0);
  return out;
};

const OPERATIONS = { add: 'source-over', subtract: 'destination-out', intersect: 'destination-in' } as const;

/** The mask as a canvas the shape of the frame: white, with the mask's weight in its alpha. */
export const renderMask = (mask: Pick<Mask, 'comps'>, view: MaskView): HTMLCanvasElement => {
  const out = blank(view.width, view.height);
  const context = out.getContext('2d')!;
  for (const [index, comp] of mask.comps.entries()) {
    const own = drawComp(comp, view);
    context.globalCompositeOperation = OPERATIONS[index === 0 ? 'add' : comp.op];
    context.drawImage(comp.invert ? inverted(own) : own, 0, 0);
  }
  return out;
};

// One render per change of a mask's shape; the overlay and the thumbnail share it.
const cache = new Map<string, { key: string; canvas: HTMLCanvasElement }>();

export const maskCanvas = (mask: Pick<Mask, 'id' | 'comps'>, view: MaskView) => {
  const key = JSON.stringify([mask.comps, view.matrix, view.width, view.height]);
  const hit = cache.get(mask.id);
  if (hit?.key === key) {
    return hit.canvas;
  }
  const canvas = renderMask(mask, view);
  cache.set(mask.id, { key, canvas });
  return canvas;
};

/** Paints a mask onto a visible canvas: flat in a colour for the overlay, or white on black for the list. */
export const paintMask = (
  target: HTMLCanvasElement,
  mask: Pick<Mask, 'id' | 'comps'>,
  view: MaskView,
  how: { kind: 'overlay'; colour: string } | { kind: 'thumb' },
) => {
  const context = target.getContext('2d');
  if (!context) {
    return;
  }
  const { width, height } = target;
  context.globalCompositeOperation = 'source-over';
  context.clearRect(0, 0, width, height);
  const drawn = maskCanvas(mask, view);
  if (how.kind === 'thumb') {
    context.fillStyle = '#000';
    context.fillRect(0, 0, width, height);
    context.drawImage(drawn, 0, 0, width, height);
    return;
  }
  context.drawImage(drawn, 0, 0, width, height);
  context.globalCompositeOperation = 'source-in';
  context.fillStyle = how.colour;
  context.fillRect(0, 0, width, height);
};
