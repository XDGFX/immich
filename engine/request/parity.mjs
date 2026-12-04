// The parity set (spec #27, Testing Decisions, seam 3): edited originals (engine/fixtures/manifest.json)
// that the browser build and immich-render must render alike, at full size, to within one 8-bit
// level. Each case is an engine request as the editor would send it; between them they reach every
// control #31 adds, Film off, both films' kinds and every input path (raws from four makers, a DNG
// with gain maps, a camera JPEG and an Ultra HDR JPEG).
const example = async (name) =>
  (await import(`./examples/${name}.json`, { with: { type: 'json' } })).default

export async function paritySet() {
  return [
    { name: 'gh5-rw2--portra400', original: 'gh5.rw2', request: await example('film-default') },
    { name: 'pixel10-dng--light-and-colour', original: 'pixel10.dng', request: await example('light-and-colour') },
    {
      name: 'dji-dng--trix400-tone',
      original: 'dji.dng',
      request: { film: { stock: 'trix400' }, light: { exposure: -0.3, contrast: 45, whites: 30, blacks: -25 } },
    },
    {
      name: 'd3200-nef--film-off-light',
      original: 'd3200.nef',
      request: {
        film: { enabled: false },
        light: { temperature: 7200, tint: -15, exposure: 0.5, highlights: -0.6, shadows: 0.4, contrast: -30 },
        colour: { vibrance: 0.4, saturation: 1.2 },
      },
    },
    { name: 'gh5-jpg--grain-film-off', original: 'gh5.jpg', request: await example('grain-film-off') },
    {
      name: 'canon-cr2--velvia50-grain',
      original: 'canon.cr2',
      request: {
        film: { stock: 'velvia50', grain: 1.5 },
        grain: { amount: 25, size: 15, roughness: 80 },
        grade: { midtones: { warmth: 0.2, level: -0.1 } },
        seed: 1234567,
      },
    },
    { name: 'pixel10-ultrahdr-jpg--portra400', original: 'pixel10-ultrahdr.jpg', request: await example('film-default') },
    { name: 'gh5-rw2--panels-off', original: 'gh5.rw2', request: await example('panels-off') },
  ]
}
