// The golden set of each process version: which originals (engine/fixtures/manifest.json), with
// which engine requests (engine/request/README.md). It is also the parity set: the Linux host
// renders each request at MAX_EDGE for the goldens (engine/scripts/goldens.mjs), and the browser
// build and immich-render render the same requests at full size for the parity test
// (engine/scripts/test-parity.mjs). Between them the cases move every control the request has.
const MAX_EDGE = 1024
const ORIGINALS = ['pixel10.dng', 'pixel10-ultrahdr.jpg', 'dji.dng', 'gh5.rw2', 'd3200.nef', 'd3200.jpg', 'canon.cr2']

export async function goldenSet(processVersion) {
  if (processVersion !== 1) throw new Error(`No golden set for process version ${processVersion}.`)
  const golden = (original, label, request, cameraModel) => ({
    name: `${original.replace(/\./g, '-')}--${label}`,
    file: `${original.replace(/\./g, '-')}--${label}.png`,
    original,
    maxEdge: MAX_EDGE,
    request,
    // A camera profile case: the camera its profile is found for (as immich-render's GET /original
    // reports it). These need Adobe's Camera Raw folder (engine/scripts/camera-raw.mjs).
    ...(cameraModel ? { cameraModel } : {}),
  })
  return [
    // Each input path through one film.
    ...ORIGINALS.map((original) => golden(original, 'portra400', { film: { stock: 'portra400' } })),
    // A black-and-white film and a slide film, through other kernels.
    golden('gh5.rw2', 'trix400', { film: { stock: 'trix400' } }),
    golden('pixel10.dng', 'velvia50', { film: { stock: 'velvia50' } }),
    // Film off, alone, with every light and colour control, and with the Grade panel.
    golden('d3200.nef', 'film-off', { film: { enabled: false } }),
    golden('d3200.nef', 'film-off-light', {
      film: { enabled: false },
      light: { temperature: 4300, tint: -15, exposure: 0.6, highlights: -0.6, shadows: 0.5 },
      colour: { vibrance: 0.4, saturation: 1.2 },
    }),
    golden('d3200.jpg', 'film-off-grade', {
      film: { enabled: false },
      grade: { shadows: { warmth: 0.3, level: -0.1 }, midtones: { tint: -0.25, level: 0.2 }, highlights: { tint: 0.3, level: -0.15 } },
    }),
    // Our stages (Immich/Stages.h), with and without a film.
    golden('d3200.nef', 'contrast-whites-blacks', {
      film: { stock: 'portra400' },
      light: { contrast: 60, whites: -40, blacks: 30 },
    }),
    golden('gh5.rw2', 'film-off-tone', { film: { enabled: false }, light: { contrast: -50, whites: 40, blacks: -30 } }),
    golden('canon.cr2', 'grain-film-off', { film: { enabled: false }, grain: { amount: 50, size: 30, roughness: 70 }, seed: 11 }),
    golden('dji.dng', 'trix400-grain', { film: { stock: 'trix400', grain: 0.6 }, grain: { amount: 35, size: 60, roughness: 20 }, seed: 5 }),
    // The film's own settings.
    golden('d3200.nef', 'portra400-strength-50', { film: { stock: 'portra400', strength: 50 } }),
    golden('gh5.rw2', 'velvia50-strength-160', { film: { stock: 'velvia50', strength: 160 }, light: { exposure: 0.3 } }),
    golden('canon.cr2', 'portra400-halation-3', { film: { stock: 'portra400', halation: 3 } }),
    // Strength with our tone stages, whose plain branch must meter as Film off does; and a
    // black-and-white film at 0, which stays black and white (engine/request/README.md).
    golden('canon.cr2', 'portra400-strength-60-tone', {
      film: { stock: 'portra400', strength: 60 },
      light: { exposure: -0.4, contrast: -45, whites: 55, blacks: -60 },
    }),
    golden('gh5.rw2', 'trix400-strength-0', { film: { stock: 'trix400', strength: 0 } }),
    golden('pixel10-ultrahdr.jpg', 'cinestill800t-halation-off', { film: { stock: 'cinestill800t', halation: -6 } }),
    // Fotufilm's light, colour and grade controls, through the browser's white balance, the
    // whole grade grid, and highlights and shadows each way.
    golden('pixel10.dng', 'portra400-light-colour-grade', {
      film: { stock: 'portra400' },
      light: { temperature: 5200, tint: 12, exposure: 0.4, highlights: -0.5, shadows: 0.3 },
      colour: { vibrance: 0.25, saturation: 0.9 },
      grade: {
        shadows: { warmth: -0.2, tint: 0.1, level: 0.05 },
        midtones: { warmth: 0.15, tint: 0.2, level: -0.1 },
        highlights: { warmth: 0.3, tint: -0.2, level: 0.1 },
      },
    }),
    golden('dji.dng', 'gold200-global-tone', {
      film: { stock: 'gold200' },
      light: { localTone: false, highlights: -0.7, shadows: 0.6, temperature: 7400, tint: -20 },
    }),
    // Camera profiles from Adobe's files, on the three fixture cameras Camera Raw has them for:
    // alone with Film off, and under a film and the light controls.
    golden('d3200.nef', 'adobe-standard-film-off', { cameraProfile: 'Adobe Standard', film: { enabled: false } }, 'Nikon D3200'),
    golden('d3200.nef', 'adobe-color-portra400', { cameraProfile: 'Adobe Color', film: { stock: 'portra400' } }, 'Nikon D3200'),
    golden('gh5.rw2', 'adobe-color-film-off', { cameraProfile: 'Adobe Color', film: { enabled: false } }, 'Panasonic DC-GH5'),
    golden('gh5.rw2', 'adobe-standard-velvia50-light', {
      cameraProfile: 'Adobe Standard',
      film: { stock: 'velvia50' },
      light: { exposure: 0.3, temperature: 5600, contrast: 20 },
    }, 'Panasonic DC-GH5'),
    golden('canon.cr2', 'adobe-standard-film-off', { cameraProfile: 'Adobe Standard', film: { enabled: false } }, 'Canon EOS 1100D'),
    // Every panel switched off renders as if left out.
    golden('gh5.rw2', 'panels-off', {
      film: { stock: 'trix400', strength: 150 },
      light: { enabled: false, exposure: 2, contrast: 100 },
      colour: { enabled: false, saturation: 0 },
      grade: { enabled: false, midtones: { level: 1 } },
      grain: { enabled: false, amount: 100 },
    }),
  ]
}
