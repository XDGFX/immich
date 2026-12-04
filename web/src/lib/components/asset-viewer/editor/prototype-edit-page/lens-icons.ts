// PROTOTYPE, throwaway (XDGFX/immich#26): lens side views generated from a few published
// dimensions. A lens is a list of coaxial parts measured in mm from the mount flange (x = 0) to the
// front; the generator turns them into hairline SVG primitives in mm space, and the component
// scales them, so every lens drawn at one scale is at true relative size.

export type Grip = 'rubber' | 'ribs' | 'fine' | 'smooth';

export type Part =
  /** Bayonet flange and the part that goes into the camera (negative x). */
  | { kind: 'mount'; rear: number; rearD: number; flangeD: number; flange: number }
  /** A plain section of barrel; `d2` tapers it towards the front. */
  | { kind: 'barrel'; from: number; to: number; d: number; d2?: number; moves?: boolean; label?: string }
  /** A grip ring: zoom or focus. */
  | { kind: 'ring'; role: 'zoom' | 'focus'; from: number; to: number; d: number; grip: Grip; moves?: boolean }
  /** Aperture ring with its scale. */
  | { kind: 'aperture'; from: number; to: number; d: number }
  /** The inner tube that slides out as a zoom extends; drawn only when extended. */
  | { kind: 'inner'; at: number; d: number }
  /** Front element seen side-on: how far its dome stands proud of the rim. */
  | { kind: 'glass'; d: number; bulge: number; moves?: boolean }
  /** Hood, from the front rim forward; petal hoods dip between petals. */
  | { kind: 'hood'; from: number; to: number; d: number; d2: number; petal?: number; moves?: boolean };

export type Lens = {
  id: string;
  maker: string;
  name: string;
  short: string;
  mount: 'Nikon F' | 'Micro Four Thirds';
  focal: [number, number];
  /** Extra length at the long end (or at whichever end extends), mm. */
  extend?: { by: number; at: 'tele' | 'wide' };
  parts: Part[];
  /** Fields taken from a photo rather than a spec sheet. */
  estimated: string[];
  sources: string[];
};

export type Prim =
  | { t: 'poly'; pts: [number, number][]; cls: string }
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; cls: string }
  | { t: 'path'; d: string; cls: string }
  | { t: 'text'; x: number; y: number; s: string; anchor: 'start' | 'middle' | 'end'; cls: string };

export type Detail = 'outline' | 'engraved' | 'drawing';

/** How far a zoom has run out at focal length `f`: 0 retracted, 1 fully extended. */
export function extension(lens: Lens, f?: number) {
  if (!lens.extend || f === undefined) return 0;
  const [w, t] = lens.focal;
  const k = Math.min(1, Math.max(0, (f - w) / (t - w)));
  return lens.extend.by * (lens.extend.at === 'tele' ? k : 1 - k);
}

/** Overall bounds in mm (x from the rear of the mount, y half-height). */
export function bounds(lens: Lens, ext = 0) {
  let x0 = 0;
  let x1 = 0;
  let r = 0;
  for (const p of lens.parts) {
    const dx = 'moves' in p && p.moves ? ext : 0;
    if (p.kind === 'mount') {
      x0 = Math.min(x0, -p.rear);
      r = Math.max(r, p.flangeD / 2);
    } else if (p.kind === 'glass') {
      x1 = Math.max(x1, frontOf(lens) + dx + p.bulge);
    } else if (p.kind === 'inner') {
      r = Math.max(r, p.d / 2);
    } else {
      x1 = Math.max(x1, p.to + dx);
      r = Math.max(r, p.d / 2, 'd2' in p && p.d2 ? p.d2 / 2 : 0);
    }
  }
  return { x0, x1, r };
}

/** Front of the barrel proper, before any hood: where the glass sits. */
function frontOf(lens: Lens) {
  let x = 0;
  for (const p of lens.parts) {
    if (p.kind === 'barrel' || p.kind === 'ring' || p.kind === 'aperture') x = Math.max(x, p.to);
  }
  return x;
}

function rect(x0: number, x1: number, d0: number, d1: number, cls: string): Prim {
  const a = d0 / 2;
  const b = d1 / 2;
  return {
    t: 'poly',
    pts: [
      [x0, -a],
      [x1, -b],
      [x1, b],
      [x0, a],
    ],
    cls,
  };
}

/**
 * Generate a lens's primitives in mm, axis along y = 0, flange at x = 0, front to the right.
 * `pxPerMm` lets texture spacing stay legible: ribs closer than ~2.4 px are thinned out.
 */
export function generate(lens: Lens, opts: { detail: Detail; ext?: number; pxPerMm: number }): Prim[] {
  const { detail, pxPerMm } = opts;
  const ext = opts.ext ?? 0;
  const out: Prim[] = [];
  const textured = detail !== 'outline';
  const front = frontOf(lens);

  // Grip ribs run along the lens, every `pitch` mm round the ring. Side-on they are lines parallel
  // to the axis at r·sin θ, bunching towards the edges; any closer than 1.6 px to the last are dropped.
  const ribs = (x0: number, x1: number, d: number, pitch: number) => {
    const r = d / 2;
    let step = pitch;
    while (step * pxPerMm < 2.4) step *= 2;
    const n = Math.floor((Math.PI * r) / step);
    let last = -Infinity;
    for (let i = 1; i < n; i++) {
      const y = -r * Math.cos((i / n) * Math.PI);
      if ((y - last) * pxPerMm < 1.6 || (r - Math.abs(y)) * pxPerMm < 1.2) continue;
      last = y;
      out.push({ t: 'line', x1: x0 + 0.6, y1: y, x2: x1 - 0.6, y2: y, cls: 'tex' });
    }
  };

  for (const p of lens.parts) {
    const dx = 'moves' in p && p.moves ? ext : 0;
    switch (p.kind) {
      case 'mount': {
        out.push(rect(-p.rear, 0, p.rearD, p.rearD, 'body'));
        out.push(rect(0, p.flange, p.flangeD, p.flangeD, 'body'));
        break;
      }
      case 'inner': {
        if (ext > 0.2) out.push(rect(p.at, p.at + ext, p.d, p.d, 'body'));
        break;
      }
      case 'barrel': {
        out.push(rect(p.from + dx, p.to + dx, p.d, p.d2 ?? p.d, 'body'));
        if (p.label && detail === 'drawing') {
          out.push({ t: 'text', x: (p.from + p.to) / 2 + dx, y: 1.2, s: p.label, anchor: 'middle', cls: 'label' });
        }
        break;
      }
      case 'ring': {
        out.push(rect(p.from + dx, p.to + dx, p.d, p.d, 'body'));
        if (textured && p.grip !== 'smooth') {
          const pitch = p.grip === 'fine' ? 0.9 : p.grip === 'ribs' ? 1.6 : 1.2;
          ribs(p.from + dx, p.to + dx, p.d, pitch);
        }
        break;
      }
      case 'aperture': {
        out.push(rect(p.from, p.to, p.d, p.d, 'body'));
        if (textured) {
          // Grip ribs on the back half; the front half carries the f-number scale, left plain.
          const mid = (p.from + p.to) / 2;
          ribs(p.from, mid, p.d, 1.6);
          out.push({ t: 'line', x1: mid, y1: -p.d / 2, x2: mid, y2: p.d / 2, cls: 'tex' });
        }
        break;
      }
      case 'glass': {
        const r = p.d / 2;
        const x = front + dx;
        if (p.bulge > 0.3) {
          out.push({ t: 'path', d: `M${x} ${-r} Q${x + p.bulge * 2} 0 ${x} ${r}`, cls: 'glass' });
        } else if (textured) {
          // A flat front element: only the retaining ring shows, a line just inside the rim.
          out.push({ t: 'line', x1: x - 0.8, y1: -r, x2: x - 0.8, y2: r, cls: 'tex' });
        }
        break;
      }
      case 'hood': {
        const x0 = p.from + dx;
        const x1 = p.to + dx;
        const a = p.d / 2;
        const b = p.d2 / 2;
        if (p.petal) {
          // Side-on, a petal hood is long at the top and bottom and dips between: draw the outer
          // profile to the tips and the dip as a curve on the front edge.
          const dip = x1 - p.petal;
          out.push({
            t: 'path',
            d: `M${x0} ${-a} L${x1} ${-b} Q${dip - (x1 - dip) * 0.2} 0 ${x1} ${b} L${x0} ${a} Z`,
            // Unfilled: the front element shows through the dip between the petals.
            cls: 'hood',
          });
        } else {
          out.push(rect(x0, x1, p.d, p.d2, 'body'));
        }
        break;
      }
    }
  }

  if (detail === 'drawing') {
    const { x0, x1, r } = bounds(lens, ext);
    const y = r + 4.5;
    // Length along the bottom, diameter up the rear.
    out.push({ t: 'line', x1: 0, y1: y, x2: x1, y2: y, cls: 'dim' });
    out.push({ t: 'line', x1: 0, y1: y - 1.5, x2: 0, y2: y + 1.5, cls: 'dim' });
    out.push({ t: 'line', x1: x1, y1: y - 1.5, x2: x1, y2: y + 1.5, cls: 'dim' });
    out.push({
      t: 'text',
      x: x1 / 2,
      y: y + 6,
      s: `${Math.round(x1)}`,
      anchor: 'middle',
      cls: 'dimtext',
    });
    const dx = x0 - 4;
    out.push({ t: 'line', x1: dx, y1: -r, x2: dx, y2: r, cls: 'dim' });
    out.push({ t: 'text', x: dx - 1.5, y: 1.6, s: `⌀${Math.round(r * 2)}`, anchor: 'end', cls: 'dimtext' });
  }
  return out;
}

// --- The lenses -------------------------------------------------------------------------------
// Filled in from manufacturer spec sheets; see `sources` and `estimated` on each.

const F = (rear = 8): Part => ({ kind: 'mount', rear, rearD: 44, flangeD: 58, flange: 2 });
const MFT: Part = { kind: 'mount', rear: 6, rearD: 38, flangeD: 48, flange: 3 };
const RING_POSITIONS = 'ring positions (from photos)';

export const LENSES: Lens[] = [
  {
    id: 'nikon-18-55-ii',
    maker: 'Nikon',
    name: 'AF-S DX Nikkor 18-55mm f/3.5-5.6G ED II',
    short: '18–55 mm f/3.5–5.6G ED II',
    mount: 'Nikon F',
    focal: [18, 55],
    extend: { by: 13, at: 'tele' },
    parts: [
      F(),
      { kind: 'barrel', from: 2, to: 4, d: 60 },
      { kind: 'barrel', from: 4, to: 22, d: 68, label: 'AF-S DX' },
      { kind: 'ring', role: 'zoom', from: 22, to: 50, d: 70.5, grip: 'rubber' },
      { kind: 'barrel', from: 50, to: 56, d: 67 },
      { kind: 'inner', at: 56, d: 58 },
      { kind: 'barrel', from: 56, to: 66, d: 58, moves: true },
      { kind: 'ring', role: 'focus', from: 66, to: 74, d: 62, grip: 'fine', moves: true },
      { kind: 'glass', d: 34, bulge: 0, moves: true },
    ],
    estimated: [RING_POSITIONS, 'extension'],
    sources: ['https://www.nikonusa.com', 'https://kenrockwell.com/nikon/18-55-ii.htm'],
  },
  {
    id: 'nikon-55-200',
    maker: 'Nikon',
    name: 'AF-S DX Zoom-Nikkor 55-200mm f/4-5.6G ED',
    short: '55–200 mm f/4–5.6G ED',
    mount: 'Nikon F',
    focal: [55, 200],
    extend: { by: 38, at: 'tele' },
    parts: [
      F(),
      { kind: 'barrel', from: 2, to: 4, d: 60 },
      { kind: 'barrel', from: 4, to: 26, d: 66, label: 'ED' },
      { kind: 'ring', role: 'zoom', from: 26, to: 58, d: 68, grip: 'rubber' },
      { kind: 'barrel', from: 58, to: 66, d: 65 },
      { kind: 'inner', at: 66, d: 58 },
      { kind: 'barrel', from: 66, to: 72, d: 58, moves: true },
      { kind: 'ring', role: 'focus', from: 72, to: 79, d: 62, grip: 'fine', moves: true },
      { kind: 'glass', d: 40, bulge: 0, moves: true },
    ],
    estimated: [RING_POSITIONS, 'extension'],
    sources: ['https://www.nikonusa.com', 'https://www.kenrockwell.com/nikon/55200.htm'],
  },
  {
    id: 'pana-12-60',
    maker: 'Panasonic',
    name: 'Lumix G Vario 12-60mm f/3.5-5.6 ASPH. Power O.I.S.',
    short: 'G Vario 12–60 mm f/3.5–5.6',
    mount: 'Micro Four Thirds',
    focal: [12, 60],
    extend: { by: 35, at: 'tele' },
    parts: [
      MFT,
      { kind: 'barrel', from: 3, to: 20, d: 64, label: 'LUMIX' },
      { kind: 'ring', role: 'zoom', from: 20, to: 44, d: 66, grip: 'ribs' },
      { kind: 'barrel', from: 44, to: 47, d: 64 },
      { kind: 'ring', role: 'focus', from: 47, to: 58, d: 65, grip: 'fine' },
      { kind: 'inner', at: 58, d: 60 },
      { kind: 'barrel', from: 58, to: 71, d: 63, moves: true },
      { kind: 'glass', d: 39, bulge: 1.5, moves: true },
    ],
    estimated: [RING_POSITIONS],
    sources: ['https://help.na.panasonic.com', 'https://www.lenstip.com/487.3-Lens_review'],
  },
  {
    id: 'pana-45-150',
    maker: 'Panasonic',
    name: 'Lumix G Vario 45-150mm f/4.0-5.6 ASPH. Mega O.I.S.',
    short: 'G Vario 45–150 mm f/4–5.6',
    mount: 'Micro Four Thirds',
    focal: [45, 150],
    extend: { by: 30, at: 'tele' },
    parts: [
      MFT,
      { kind: 'barrel', from: 3, to: 18, d: 60, label: 'LUMIX' },
      { kind: 'ring', role: 'zoom', from: 18, to: 46, d: 62, grip: 'rubber' },
      { kind: 'barrel', from: 46, to: 52, d: 60 },
      { kind: 'ring', role: 'focus', from: 52, to: 62, d: 61, grip: 'fine' },
      { kind: 'inner', at: 62, d: 55 },
      { kind: 'barrel', from: 62, to: 73, d: 58, moves: true },
      { kind: 'glass', d: 36, bulge: 0, moves: true },
    ],
    estimated: [RING_POSITIONS, 'extension'],
    sources: ['https://help.na.panasonic.com', 'https://photozone.de/m43/845-panasonic45150f456'],
  },
  {
    id: 'samyang-10',
    maker: 'Samyang',
    name: '10mm f/2.8 ED AS NCS CS',
    short: '10 mm f/2.8 ED AS NCS CS',
    mount: 'Nikon F',
    focal: [10, 10],
    parts: [
      F(),
      { kind: 'barrel', from: 2, to: 3, d: 60 },
      { kind: 'aperture', from: 3, to: 11, d: 66 },
      { kind: 'barrel', from: 11, to: 20, d: 68, label: 'SAMYANG' },
      { kind: 'ring', role: 'focus', from: 20, to: 55, d: 72, grip: 'rubber' },
      { kind: 'barrel', from: 55, to: 70, d: 74, d2: 80 },
      { kind: 'glass', d: 72, bulge: 9 },
      { kind: 'hood', from: 70, to: 103.6, d: 80, d2: 87, petal: 15.6 },
    ],
    estimated: [RING_POSITIONS, 'hood petals'],
    sources: ['https://www.lksamyang.com/en/product/product-view.php?seq=343', 'https://www.lenstip.com/407.3'],
  },
  {
    id: 'nikon-50-18d',
    maker: 'Nikon',
    name: 'AF Nikkor 50mm f/1.8D',
    short: '50 mm f/1.8D',
    mount: 'Nikon F',
    focal: [50, 50],
    parts: [
      F(9),
      { kind: 'aperture', from: 2, to: 10, d: 63.5 },
      { kind: 'barrel', from: 10, to: 24, d: 62, label: '50' },
      { kind: 'ring', role: 'focus', from: 24, to: 36.5, d: 62, grip: 'rubber' },
      { kind: 'barrel', from: 36.5, to: 39, d: 58 },
      { kind: 'glass', d: 28, bulge: 0 },
    ],
    estimated: [RING_POSITIONS],
    sources: ['https://www.nikonusa.com', 'https://imaging-resource.com/lenses/nikon/50mm-f1.8d-af-nikkor/specifications'],
  },
];

export function lensById(id: string) {
  return LENSES.find((l) => l.id === id) ?? LENSES[0];
}

/** Match an EXIF lens model string to one of the drawn lenses. */
export function lensForExif(model?: string | null) {
  if (!model) return undefined;
  const m = model.toLowerCase();
  if (m.includes('18-55') || m.includes('18.0-55')) return lensById('nikon-18-55-ii');
  if (m.includes('55-200') || m.includes('55.0-200')) return lensById('nikon-55-200');
  if (m.includes('12-60')) return lensById('pana-12-60');
  if (m.includes('45-150')) return lensById('pana-45-150');
  if (m.includes('50mm f/1.8') || m.includes('50.0 mm f/1.8')) return lensById('nikon-50-18d');
  return undefined;
}
