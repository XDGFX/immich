// Immich fork: the crop's geometry (README.md, "Version 4: geometry"), the one place its numbers
// become a frame: the frame's size and centre, and where a frame point lies in the turned
// photograph. Both hosts and the app use these formulas.

/**
 * The frame a crop gives in a turned photograph of `width` × `height` pixels: the rectangle with
 * (left, top) and (right, bottom) as opposite corners (points of the turned photograph, fractions of
 * its width and height), its sides along the photograph's axes turned by `angle` degrees clockwise.
 * Returns its centre and exact size in turned-photograph pixels, and its size in whole pixels.
 */
export function cropFrame(crop, width, height) {
  if (!crop.enabled) return { cx: width / 2, cy: height / 2, width, height, pixelWidth: width, pixelHeight: height, angle: 0 }
  const a = (crop.angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
  const dx = (crop.right - crop.left) * width, dy = (crop.bottom - crop.top) * height
  const w = Math.abs(dx * c + dy * s), h = Math.abs(-dx * s + dy * c)
  return {
    cx: ((crop.left + crop.right) / 2) * width,
    cy: ((crop.top + crop.bottom) / 2) * height,
    width: w,
    height: h,
    pixelWidth: Math.round(w),
    pixelHeight: Math.round(h),
    angle: crop.angle,
  }
}

/** Where the frame point (s, t), fractions of the frame, lies in the turned photograph, in pixels. */
export function frameToTurned(frame, s, t) {
  const a = (frame.angle * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a)
  const dx = (s - 0.5) * frame.width, dy = (t - 0.5) * frame.height
  return [frame.cx + dx * c - dy * sn, frame.cy + dx * sn + dy * c]
}

/** The inverse: a turned-photograph pixel point as fractions (s, t) of the frame. */
export function turnedToFrame(frame, x, y) {
  const a = (frame.angle * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a)
  const ox = x - frame.cx, oy = y - frame.cy
  return [0.5 + (ox * c + oy * sn) / frame.width, 0.5 + (-ox * sn + oy * c) / frame.height]
}

/** The geometry stage's values, in Immich/Geometry.h GeometryField order. */
export const GEOMETRY_FIELDS = [
  'affine0', 'affine1', 'affine2', 'affine3', 'affine4', 'affine5', 'lensOn', 'lensX', 'lensY', 'lensScale',
  'vignetteAmount', 'vignetteStart', 'vignetteX', 'vignetteY', 'vignetteScale', 'inputScale',
  'photographWidth', 'photographHeight',
]

/** A turned-photograph pixel point back in the photograph: undo the mirror, then the clockwise turns. */
export function turnedToPhotograph(quarterTurns, mirror, width, height, x, y) {
  const turnedWidth = quarterTurns % 2 ? height : width
  const mx = mirror ? turnedWidth - x : x
  switch (quarterTurns) {
    case 1: return [y, height - mx]
    case 2: return [width - mx, height - y]
    case 3: return [width - y, mx]
    default: return [mx, y]
  }
}

/** A point of the decoded original (before its EXIF orientation, `width` × `height`) in the photograph. */
export function orientedPoint(orientation, width, height, x, y) {
  switch (orientation) {
    case 2: return [width - x, y]
    case 3: return [width - x, height - y]
    case 4: return [x, height - y]
    case 5: return [y, x]
    case 6: return [height - y, x]
    case 7: return [height - y, width - x]
    case 8: return [y, width - x]
    default: return [x, y]
  }
}

/**
 * Everything the geometry stage is handed for a parsed request's `crop` and `lens`, or null when it
 * has nothing to do. `photograph` is { width, height } at full size (after the original's
 * orientation), `orientation` the original's EXIF orientation, `model` the lens data's radial model
 * (lens-model.mjs; null for none), `table` lensTable's sampling of it, `scale` the render's pixels
 * per photograph pixel. Returns { output: { width, height }, values (GEOMETRY_FIELDS order), table
 * (4 a sample: red, green and blue source ratios and the gain; null for none), frame }.
 */
export function geometryPlan({ crop, lens }, { photograph, orientation = 1, model = null, table = null, scale = 1 }) {
  const { width: W, height: H } = photograph
  const turned = crop.enabled && crop.quarterTurns % 2 ? { width: H, height: W } : { width: W, height: H }
  const frame = cropFrame(crop, turned.width, turned.height)
  const identityCrop = !crop.enabled || (crop.quarterTurns === 0 && !crop.mirror && crop.angle === 0 &&
    crop.left === 0 && crop.top === 0 && crop.right === 1 && crop.bottom === 1)
  if (identityCrop && !table && !lens.vignetteAmount) return null
  const output = { width: Math.max(1, Math.round(frame.width * scale)), height: Math.max(1, Math.round(frame.height * scale)) }
  // Output pixel centre (u, v) -> frame fraction -> turned photograph -> photograph: affine, in doubles.
  const turns = crop.enabled ? crop.quarterTurns : 0, mirror = crop.enabled && crop.mirror
  const at = (u, v) => turnedToPhotograph(turns, mirror, W, H, ...frameToTurned(frame, u / output.width, v / output.height))
  const [o0, o1] = at(0, 0), [x0, x1] = at(1, 0), [y0, y1] = at(0, 1)
  const values = Object.fromEntries(GEOMETRY_FIELDS.map((f) => [f, 0]))
  Object.assign(values, {
    affine0: o0, affine1: x0 - o0, affine2: y0 - o0, affine3: o1, affine4: x1 - o1, affine5: y1 - o1,
    vignetteAmount: lens.vignetteAmount / 100, vignetteStart: 0.2 + 0.6 * (lens.vignetteMidpoint / 100),
    vignetteX: W / 2, vignetteY: H / 2, vignetteScale: 1 / Math.hypot(W / 2, H / 2),
    inputScale: scale, photographWidth: W, photographHeight: H,
  })
  let samples = null
  if (table && model) {
    const decoded = orientation >= 5 ? { width: H, height: W } : { width: W, height: H }
    const [lx, ly] = orientedPoint(orientation, decoded.width, decoded.height, ...table.centre)
    Object.assign(values, { lensOn: 1, lensX: lx, lensY: ly, lensScale: (table.ratios.length / 3 - 1) / table.reach })
    samples = []
    for (let i = 0; i < table.gains.length; i++) samples.push(table.ratios[3 * i], table.ratios[3 * i + 1], table.ratios[3 * i + 2], table.gains[i])
  }
  return { output, values: GEOMETRY_FIELDS.map((f) => values[f]), table: samples, frame }
}

/**
 * The rectangle of the photograph, at the render's scale, that the output rectangle `rect` reads
 * (with the 4 × 4 sampling's reach), clamped to the photograph: { x, y, width, height }.
 */
export function sourceBounds(plan, rect) {
  const v = Object.fromEntries(GEOMETRY_FIELDS.map((f, i) => [f, plan.values[i]]))
  const k = v.inputScale, last = [Math.round(v.photographWidth * k) - 1, Math.round(v.photographHeight * k) - 1]
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const step = 8
  const visit = (u, w) => {
    const px = v.affine0 + v.affine1 * u + v.affine2 * w, py = v.affine3 + v.affine4 * u + v.affine5 * w
    const ratios = [1, 1, 1]
    if (v.lensOn) {
      const position = Math.min(Math.max(Math.hypot(px - v.lensX, py - v.lensY) * v.lensScale, 0), plan.table.length / 4 - 1)
      const i = Math.min(Math.floor(position), plan.table.length / 4 - 2), t = position - i
      for (let c = 0; c < 3; c++) ratios[c] = plan.table[4 * i + c] + t * (plan.table[4 * (i + 1) + c] - plan.table[4 * i + c])
    }
    for (const r of ratios) {
      const sx = (v.lensX + (px - v.lensX) * r) * k - 0.5, sy = (v.lensY + (py - v.lensY) * r) * k - 0.5
      minX = Math.min(minX, sx); maxX = Math.max(maxX, sx); minY = Math.min(minY, sy); maxY = Math.max(maxY, sy)
    }
  }
  for (let y = rect.y; y <= rect.y + rect.height; y += step)
    for (let x = rect.x; x <= rect.x + rect.width; x += step) visit(x + 0.5, y + 0.5)
  for (let x = rect.x; x <= rect.x + rect.width; x++) { visit(x + 0.5, rect.y + 0.5); visit(x + 0.5, rect.y + rect.height - 0.5) }
  for (let y = rect.y; y <= rect.y + rect.height; y++) { visit(rect.x + 0.5, y + 0.5); visit(rect.x + rect.width - 0.5, y + 0.5) }
  // The 4 × 4 neighbourhood, and a margin for curvature between the points visited.
  const x0 = Math.max(0, Math.floor(minX) - 1 - 4), y0 = Math.max(0, Math.floor(minY) - 1 - 4)
  const x1 = Math.min(last[0], Math.ceil(maxX) + 2 + 4), y1 = Math.min(last[1], Math.ceil(maxY) + 2 + 4)
  const cx0 = Math.min(x0, last[0]), cy0 = Math.min(y0, last[1])
  return { x: cx0, y: cy0, width: Math.max(1, x1 - cx0 + 1), height: Math.max(1, y1 - cy0 + 1) }
}

/**
 * The part of the turned photograph that has pixels after lens correction: a polygon of
 * turned-photograph fractions (the rectangle's own corners without a lens), found along 180 rays
 * from its centre (lens corrections are radial, so the part is star-shaped about it). For "Keep
 * photo in frame": a crop whose corners lie inside shows no edge.
 */
export function validRegion({ crop, lens }, { photograph, orientation = 1, model = null, table = null }) {
  const turns = crop.enabled ? crop.quarterTurns : 0, mirror = crop.enabled && crop.mirror
  const { width: W, height: H } = photograph
  const [tw, th] = turns % 2 ? [H, W] : [W, H]
  if (!model || !table) return [[0, 0], [1, 0], [1, 1], [0, 1]]
  const decoded = orientation >= 5 ? { width: H, height: W } : { width: W, height: H }
  const [lx, ly] = orientedPoint(orientation, decoded.width, decoded.height, ...table.centre)
  const samples = table.ratios.length / 3
  const inside = (x, y) => {
    const [px, py] = turnedToPhotograph(turns, mirror, W, H, x, y)
    const position = Math.min(Math.hypot(px - lx, py - ly) * ((samples - 1) / table.reach), samples - 1)
    const i = Math.min(Math.floor(position), samples - 2), t = position - i
    const ratio = table.ratios[3 * i + 1] + t * (table.ratios[3 * (i + 1) + 1] - table.ratios[3 * i + 1])
    const sx = lx + (px - lx) * ratio, sy = ly + (py - ly) * ratio
    return sx >= 0 && sy >= 0 && sx <= W && sy <= H
  }
  const points = []
  for (let k = 0; k < 180; k++) {
    const a = (k / 180) * 2 * Math.PI, dx = Math.cos(a), dy = Math.sin(a)
    // As far as the rectangle's edge along this ray, then back in until the source is inside.
    const edge = Math.min(dx ? (dx > 0 ? tw / 2 : -tw / 2) / dx : Infinity, dy ? (dy > 0 ? th / 2 : -th / 2) / dy : Infinity)
    let low = 0, high = edge
    if (!inside(tw / 2 + dx * edge, th / 2 + dy * edge))
      for (let step = 0; step < 30; step++) {
        const mid = (low + high) / 2
        if (inside(tw / 2 + dx * mid, th / 2 + dy * mid)) low = mid
        else high = mid
      }
    else low = edge
    points.push([(tw / 2 + dx * low) / tw, (th / 2 + dy * low) / th])
  }
  return points
}
