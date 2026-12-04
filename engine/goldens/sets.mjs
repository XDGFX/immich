// The golden set of each process version: which originals (engine/fixtures/manifest.json), with
// which engine requests (engine/request/README.md), at what size. The Linux host renders each
// request as engine/request/engine-request.mjs hands it over, the way immich-render does.
const MAX_EDGE = 1024
const ORIGINALS = ['pixel10.dng', 'pixel10-ultrahdr.jpg', 'dji.dng', 'gh5.rw2', 'd3200.nef', 'gh5.jpg', 'canon.cr2']

export async function goldenSet(processVersion) {
  if (processVersion !== 1) throw new Error(`No golden set for process version ${processVersion}.`)
  const golden = (original, label, request) => ({
    file: `${original.replace(/\./g, '-')}--${label}.png`,
    original,
    maxEdge: MAX_EDGE,
    request,
  })
  return [
    ...ORIGINALS.map((original) => golden(original, 'portra400', { film: { stock: 'portra400' } })),
    // A black-and-white film and a slide film, through other kernels.
    golden('gh5.rw2', 'trix400', { film: { stock: 'trix400' } }),
    golden('pixel10.dng', 'velvia50', { film: { stock: 'velvia50' } }),
    // Film off, and each of our own stages (Immich/Stages.h), with and without a film.
    golden('d3200.nef', 'film-off', { film: { enabled: false } }),
    golden('d3200.nef', 'contrast-whites-blacks', {
      film: { stock: 'portra400' },
      light: { contrast: 60, whites: -40, blacks: 30 },
    }),
    golden('gh5.rw2', 'film-off-tone', { film: { enabled: false }, light: { contrast: -50, whites: 40, blacks: -30 } }),
    golden('canon.cr2', 'grain-film-off', { film: { enabled: false }, grain: { amount: 50, size: 30, roughness: 70 }, seed: 11 }),
    golden('dji.dng', 'trix400-grain', { film: { stock: 'trix400' }, grain: { amount: 35, size: 60, roughness: 20 }, seed: 5 }),
    // Fotufilm's own light, colour and grade controls through the browser's white balance.
    golden('pixel10.dng', 'portra400-light-colour-grade', {
      film: { stock: 'portra400' },
      light: { temperature: 5200, tint: 12, exposure: 0.4, highlights: -0.5, shadows: 0.3 },
      colour: { vibrance: 0.25, saturation: 0.9 },
      grade: { shadows: { warmth: -0.2, tint: 0.1, level: 0.05 }, highlights: { warmth: 0.3 } },
    }),
  ]
}
