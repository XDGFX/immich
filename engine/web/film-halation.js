// Immich fork: a film's own halation in the Effects panel's numbers (engine/request/README.md,
// `effects.halation`), for the panel to start from when a film is set: read off the film's pack,
// where Fotufilm sealed it (FOTUFILM_CONFIG_HALATION*). No browser-only imports: tested in Node.

/**
 * `configuration` is a pack's configuration, `CONFIG` Fotufilm's slot offsets, `shortEdge` the
 * pack's frame's short edge in pixels. Returns { amount, radius, colour }:
 *   amount, the red record's returned share, %;
 *   radius, the red record's halo as one Gaussian (its scales' triple boxes, sigma² = r² + r each,
 *     mixed by the film's own weights), as micrometres of a 35 mm frame's 24 mm short edge;
 *   colour, how close the green record's return is to the red's (0 at 5% of it or less, 1 equal).
 */
export function filmHalation(configuration, CONFIG, shortEdge) {
  const share = (c) => configuration[CONFIG.HALATION + c]
  const red = share(0)
  if (!(red > 0)) return { amount: 0, radius: 150, colour: 0 }
  let variance = 0, weight = 0
  for (let k = 0; k < 3; k++) {
    const w = configuration[CONFIG.HALATION_KERNEL + k], r = configuration[CONFIG.HALATION_RADIUS + k]
    variance += w * (r * r + r)
    weight += w
  }
  const sigma = Math.sqrt(variance / Math.max(weight, 1e-12))
  const ratio = share(1) / red
  const round = (v, step) => Math.round(v / step) * step
  return {
    amount: round(Math.min(100, 100 * red), 0.01),
    radius: round(Math.min(1000, (sigma / shortEdge) * 24000), 1),
    colour: round(Math.min(1, Math.max(0, (ratio - 0.05) / 0.95)), 0.01),
  }
}
