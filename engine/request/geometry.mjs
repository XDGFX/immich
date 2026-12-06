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
