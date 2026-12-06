// The golden set of each process version: which originals (engine/fixtures/manifest.json), with
// which engine requests (engine/request/README.md). It is also the parity set: the Linux host
// renders each request at MAX_EDGE for the goldens (engine/scripts/goldens.mjs), and the browser
// build and immich-render render the same requests at full size for the parity test
// (engine/scripts/test-parity.mjs). Between them the cases move every control the request has.
const MAX_EDGE = 1024
const ORIGINALS = ['pixel10.dng', 'pixel10-ultrahdr.jpg', 'dji.dng', 'gh5.rw2', 'd3200.nef', 'd3200.jpg', 'canon.cr2']

export async function goldenSet(processVersion) {
  if (processVersion !== 1) throw new Error(`No golden set for process version ${processVersion}.`)
  const golden = (original, label, request, cameraModel, sameAs) => ({
    name: `${original.replace(/\./g, '-')}--${label}`,
    file: `${original.replace(/\./g, '-')}--${label}.png`,
    original,
    maxEdge: MAX_EDGE,
    request,
    // A camera profile case: the camera its profile is found for (as immich-render's GET /original
    // reports it). These need Adobe's Camera Raw folder (engine/scripts/camera-raw.mjs).
    ...(cameraModel ? { cameraModel } : {}),
    // A golden that must render byte for byte as another (every control at its default).
    ...(sameAs ? { sameAs } : {}),
  })
  const defaults = (await import('../request/engine-request.mjs')).parseEngineRequest({})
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
    // Request version 3 (engine/request/README.md): each control once, with and without a film. At
    // this size sharpening, noise reduction and texture are sized to the original and barely show;
    // the parity test renders every case at full size, where they do.
    golden('d3200.nef', 'curve-points', {
      film: { enabled: false },
      curve: { point: { rgb: [[0, 8], [64, 52], [128, 140], [192, 214], [255, 250]], red: [[0, 0], [128, 120], [255, 255]], blue: [[0, 12], [255, 240]] } },
    }),
    golden('gh5.rw2', 'portra400-parametric-curve', {
      film: { stock: 'portra400' },
      curve: { parametric: { shadows: 40, darks: -20, lights: 25, highlights: -45, shadowSplit: 20, midtoneSplit: 45, highlightSplit: 80 } },
    }),
    golden('pixel10.dng', 'hsl', {
      film: { enabled: false },
      hsl: { hue: { orange: -15, green: 30, blue: -20 }, saturation: { yellow: 35, aqua: -50, blue: 40 }, luminance: { orange: 20, blue: -45, green: -25 } },
    }),
    golden('canon.cr2', 'black-and-white-mix', {
      film: { enabled: false },
      blackAndWhite: { enabled: true, red: 40, orange: 30, yellow: 10, green: -30, aqua: -20, blue: -60, purple: 15, magenta: 25 },
    }),
    golden('gh5.rw2', 'trix400-split-toning', {
      film: { stock: 'trix400' },
      splitToning: { shadowHue: 215, shadowSaturation: 35, highlightHue: 42, highlightSaturation: 30, balance: -20 },
    }),
    golden('dji.dng', 'calibration', {
      film: { enabled: false },
      calibration: { shadowTint: 25, redHue: 30, redSaturation: 20, greenHue: -25, greenSaturation: 15, blueHue: 20, blueSaturation: -30 },
    }),
    golden('d3200.jpg', 'vignette-paint-overlay', { film: { enabled: false }, vignette: { amount: 45, midpoint: 30, roundness: -40, feather: 80, style: 'paint-overlay' } }),
    golden('pixel10-ultrahdr.jpg', 'portra400-vignette', { film: { stock: 'portra400' }, vignette: { amount: -60, midpoint: 40, roundness: 50, feather: 60, highlights: 40 } }),
    golden('d3200.nef', 'texture-clarity', { film: { enabled: false }, light: { texture: 60, clarity: 50 } }),
    golden('dji.dng', 'velvia50-dehaze', { film: { stock: 'velvia50' }, light: { dehaze: 45 } }),
    golden('gh5.rw2', 'sharpening', { film: { enabled: false }, sharpening: { amount: 90, radius: 1.2, detail: 35, masking: 25 } }),
    golden('canon.cr2', 'noise-reduction', {
      film: { enabled: false },
      noiseReduction: { luminance: 45, luminanceDetail: 40, luminanceContrast: 20, colour: 50, colourDetail: 40, colourSmoothness: 60 },
    }),
    golden('pixel10.dng', 'halation-film-off', { film: { enabled: false }, effects: { halation: { amount: 15, radius: 250, colour: 0.1 } } }),
    golden('d3200.nef', 'portra400-every-control', {
      film: { stock: 'portra400', strength: 80 },
      light: { exposure: 0.2, contrast: 15, texture: 25, clarity: 20, dehaze: 15 },
      curve: { parametric: { shadows: 15 }, point: { rgb: [[0, 0], [128, 134], [255, 255]] } },
      hsl: { saturation: { blue: 20 }, luminance: { orange: 10 } },
      splitToning: { shadowHue: 200, shadowSaturation: 15, highlightHue: 45, highlightSaturation: 10 },
      calibration: { redHue: 10, blueSaturation: 10 },
      vignette: { amount: -25 },
      sharpening: { amount: 50 },
      noiseReduction: { luminance: 20, colour: 25 },
      effects: { halation: { amount: 5 } },
      grain: { amount: 20 },
      seed: 3,
    }),
    // The other vignette style, at a hard rectangle; texture, clarity and dehaze taking away; the
    // scene pass on a JPEG (the browser reads it through its 8-bit decode); HSL's hue at its ends,
    // where turning saturated colours runs out of gamut; a halation smaller than two pixels.
    golden('canon.cr2', 'vignette-colour-priority', { film: { enabled: false }, vignette: { amount: -55, midpoint: 35, roundness: -100, feather: 40, highlights: 70, style: 'colour-priority' } }),
    golden('gh5.rw2', 'negative-texture-clarity-dehaze', { film: { enabled: false }, light: { texture: -60, clarity: -50, dehaze: -40 } }),
    golden('d3200.jpg', 'portra400-scene-pass', {
      film: { stock: 'portra400' },
      light: { texture: 30, clarity: 35, dehaze: 25 },
      sharpening: { amount: 80, detail: 60 },
      noiseReduction: { luminance: 30, colour: 40 },
      effects: { halation: { amount: 10, radius: 200 } },
    }),
    golden('pixel10-ultrahdr.jpg', 'hsl-hue-ends', { film: { enabled: false }, hsl: { hue: { red: -100, orange: 100, green: -100, aqua: 100, blue: 100, purple: -100 } } }),
    golden('dji.dng', 'halation-small', { film: { enabled: false }, effects: { halation: { amount: 60, radius: 5, colour: 1 } } }),
    // The requests of parity's region cases (engine/scripts/test-parity.mjs), whole: their region
    // must match the whole frame (parity's to check); their look is held here.
    golden('d3200.nef', 'detail', { film: { enabled: false }, sharpening: { amount: 80, radius: 1, detail: 30, masking: 20 }, noiseReduction: { luminance: 40, colour: 30 }, light: { texture: 30 } }),
    golden('gh5.rw2', 'portra400-presence', { film: { stock: 'portra400' }, light: { clarity: 40, dehaze: 30 }, vignette: { amount: -40 }, effects: { halation: { amount: 20 } }, sharpening: { amount: 60 } }),
    golden('canon.cr2', 'position', { film: { enabled: false }, light: { clarity: -30, dehaze: 25 }, vignette: { amount: -50, roundness: -100, style: 'colour-priority', highlights: 50 }, grain: { amount: 40 }, effects: { halation: { amount: 15, radius: 80 } }, seed: 7 }),
    golden('d3200.jpg', 'portra400-scene-pass-corner', { film: { stock: 'portra400' }, light: { texture: -40, clarity: 35 }, sharpening: { amount: 70, masking: 10 }, noiseReduction: { luminance: 25, colour: 30 }, vignette: { amount: -45 }, grain: { amount: 25 }, seed: 2 }),
    // Every version-3 control at its default: byte for byte the request without them.
    golden('d3200.nef', 'portra400-version-3-defaults', { ...structuredClone(defaults), film: { stock: 'portra400' } },
      undefined, 'd3200-nef--portra400'),
    // Request version 4: geometry (written with #36; approved only with the integrated branch).
    // A Lightroom-style crop (turned, straightened); each kind of lens data: a RW2's built-in tag
    // under a film, a DNG's three-plane warp, an off-centre warp on an orientation-6 DNG, an Adobe
    // lens profile pinned for another lens (Camera Raw's folder), a Lensfun lens (converted data);
    // the manual settings alone.
    golden('d3200.nef', 'crop-turned-straightened', {
      requestVersion: 4,
      film: { enabled: false },
      crop: { quarterTurns: 1, angle: -3.56, left: 0.08, top: 0.0766, right: 0.93, bottom: 0.95 },
    }),
    golden('gh5.rw2', 'portra400-built-in-lens', { requestVersion: 4, film: { stock: 'portra400' }, lens: { builtIn: true } }),
    golden('dji.dng', 'built-in-lens-cropped', {
      requestVersion: 4,
      film: { enabled: false },
      lens: { builtIn: true, chromaticAberrationScale: 150 },
      crop: { angle: 2, left: 0.05, top: 0.05, right: 0.95, bottom: 0.95 },
    }),
    golden('pixel10.dng', 'built-in-lens-off-centre', { requestVersion: 4, film: { enabled: false }, lens: { builtIn: true } }),
    golden('d3200.nef', 'adobe-lens-profile', {
      requestVersion: 4,
      film: { enabled: false },
      lens: { profile: { source: 'adobe', file: 'NIKON D90 (Nikon AF-S DX Zoom-NIKKOR 18-55mm f3.5-5.6G ED II) - RAW.lcp' }, vignettingScale: 90 },
    }),
    golden('canon.cr2', 'lensfun-lens', {
      requestVersion: 4,
      film: { enabled: false },
      lens: { profile: { source: 'lensfun', maker: 'Canon', model: 'Canon EF-S 18-55mm f/3.5-5.6 IS II' } },
    }),
    golden('d3200.jpg', 'manual-lens', { requestVersion: 4, film: { enabled: false }, lens: { manualDistortion: 30, vignetteAmount: -40, vignetteMidpoint: 30 } }),
    // Request version 5: masks (written with #35, not yet rendered). Each component kind alone, each
    // operation, each group of local adjustments, two masks overlapping, and masks under a crop;
    // points are turned-photograph fractions. As with version 3, effects and detail are sized to
    // the original and show at full size in the parity test.
    golden('d3200.nef', 'mask-brush', {
      requestVersion: 5,
      film: { enabled: false },
      masks: [{
        adjustments: { exposure: 1 },
        comps: [{
          kind: 'brush',
          strokes: [
            { size: 14, feather: 60, pts: [{ x: 0.15, y: 0.3 }, { x: 0.35, y: 0.35 }, { x: 0.55, y: 0.3 }, { x: 0.75, y: 0.4 }] },
            { size: 10, feather: 30, flow: 40, pts: [{ x: 0.3, y: 0.65 }, { x: 0.5, y: 0.7 }, { x: 0.7, y: 0.62 }] },
            { size: 5, feather: 20, erase: true, pts: [{ x: 0.45, y: 0.2 }, { x: 0.45, y: 0.5 }] },
          ],
        }],
      }],
    }),
    golden('gh5.rw2', 'mask-linear', {
      requestVersion: 5,
      film: { enabled: false },
      masks: [{ adjustments: { exposure: -1, saturation: 30 }, comps: [{ kind: 'linear', a: { x: 0.5, y: 0.1 }, b: { x: 0.5, y: 0.5 } }] }],
    }),
    golden('dji.dng', 'portra400-mask-radial', {
      requestVersion: 5,
      film: { stock: 'portra400' },
      masks: [{ adjustments: { exposure: 0.8, temp: 30 }, comps: [{ kind: 'radial', c: { x: 0.55, y: 0.45 }, rx: 0.3, ry: 0.15, angle: 35, feather: 40 }] }],
    }),
    golden('canon.cr2', 'mask-subtract', {
      requestVersion: 5,
      film: { enabled: false },
      masks: [{
        adjustments: { exposure: 0.9, saturation: -60 },
        comps: [
          { kind: 'radial', c: { x: 0.5, y: 0.5 }, rx: 0.4, ry: 0.4, feather: 30 },
          { kind: 'linear', op: 'subtract', a: { x: 0.45, y: 0.5 }, b: { x: 0.65, y: 0.5 } },
        ],
      }],
    }),
    // The same request with moire and defringe set, which no stage reads: byte for byte the above.
    golden('canon.cr2', 'mask-moire-defringe-ignored', {
      requestVersion: 5,
      film: { enabled: false },
      masks: [{
        adjustments: { exposure: 0.9, saturation: -60, moire: 70, defringe: -40 },
        comps: [
          { kind: 'radial', c: { x: 0.5, y: 0.5 }, rx: 0.4, ry: 0.4, feather: 30 },
          { kind: 'linear', op: 'subtract', a: { x: 0.45, y: 0.5 }, b: { x: 0.65, y: 0.5 } },
        ],
      }],
    }, undefined, 'canon-cr2--mask-subtract'),
    // An orientation-6 DNG, so the brush's fractions are in the photograph after its turn.
    golden('pixel10.dng', 'mask-intersect', {
      requestVersion: 5,
      film: { enabled: false },
      masks: [{
        adjustments: { exposure: 1.2 },
        comps: [
          { kind: 'brush', strokes: [{ size: 30, feather: 50, pts: [{ x: 0.2, y: 0.25 }, { x: 0.8, y: 0.75 }] }] },
          { kind: 'linear', op: 'intersect', a: { x: 0.4, y: 0 }, b: { x: 0.6, y: 0 } },
        ],
      }],
    }),
    golden('d3200.jpg', 'mask-invert-component', {
      requestVersion: 5,
      film: { enabled: false },
      masks: [{
        adjustments: { exposure: -0.8 },
        comps: [
          { kind: 'linear', a: { x: 0, y: 0.8 }, b: { x: 0, y: 0.4 } },
          { kind: 'radial', invert: true, c: { x: 0.5, y: 0.45 }, rx: 0.25, ry: 0.3, feather: 60 },
        ],
      }],
    }),
    // A mask inverted as the edit model inverts one: [radial add, linear add] becomes its first
    // component inverted and the later `add` an inverted `intersect`.
    golden('gh5.rw2', 'mask-stack-inverted', {
      requestVersion: 5,
      film: { enabled: false },
      masks: [{
        adjustments: { exposure: -1, saturation: -50 },
        comps: [
          { kind: 'radial', invert: true, c: { x: 0.35, y: 0.5 }, rx: 0.2, ry: 0.25, angle: -15, feather: 50 },
          { kind: 'linear', op: 'intersect', invert: true, a: { x: 0.8, y: 0.5 }, b: { x: 0.6, y: 0.5 } },
        ],
      }],
    }),
    // Each group of local adjustments.
    golden('d3200.nef', 'mask-light', {
      requestVersion: 5,
      film: { enabled: false },
      masks: [{
        adjustments: { exposure: 0.5, contrast: 50, highlights: -60, shadows: 50, whites: 30, blacks: -40 },
        comps: [{ kind: 'radial', c: { x: 0.5, y: 0.5 }, rx: 0.35, ry: 0.4, feather: 70 }],
      }],
    }),
    golden('pixel10.dng', 'mask-colour', {
      requestVersion: 5,
      film: { enabled: false },
      masks: [{
        adjustments: { temp: -50, tint: 30, hue: 40, saturation: 40, colourHue: 30, colourSat: 60 },
        comps: [{ kind: 'linear', a: { x: 0.2, y: 0.5 }, b: { x: 0.6, y: 0.5 } }],
      }],
    }),
    golden('dji.dng', 'mask-effects', {
      requestVersion: 5,
      film: { enabled: false },
      masks: [{
        adjustments: { texture: 70, clarity: 60, dehaze: 50 },
        comps: [{ kind: 'radial', c: { x: 0.5, y: 0.4 }, rx: 0.45, ry: 0.3, feather: 40 }],
      }],
    }),
    // Sharpening on the left, softening and noise reduction on the right.
    golden('gh5.rw2', 'mask-detail', {
      requestVersion: 5,
      film: { enabled: false },
      sharpening: { amount: 30 },
      noiseReduction: { luminance: 10 },
      masks: [
        { adjustments: { sharpness: 90 }, comps: [{ kind: 'linear', a: { x: 0.55, y: 0.5 }, b: { x: 0.4, y: 0.5 } }] },
        { adjustments: { sharpness: -70, noise: 60 }, comps: [{ kind: 'linear', a: { x: 0.45, y: 0.5 }, b: { x: 0.6, y: 0.5 } }] },
      ],
    }),
    // Two masks whose amounts add where they overlap.
    golden('d3200.jpg', 'masks-overlapping', {
      requestVersion: 5,
      film: { stock: 'portra400' },
      masks: [
        { adjustments: { exposure: 0.6, saturation: 30 }, comps: [{ kind: 'radial', c: { x: 0.4, y: 0.5 }, rx: 0.25, ry: 0.3, feather: 50 }] },
        { adjustments: { exposure: 0.6, temp: 40 }, comps: [{ kind: 'radial', c: { x: 0.6, y: 0.5 }, rx: 0.25, ry: 0.3, feather: 50 }] },
      ],
    }),
    // Masks follow the turned photograph: under a turned, straightened crop, and with the crop
    // switched off but its turn kept.
    golden('d3200.nef', 'mask-crop-turned-straightened', {
      requestVersion: 5,
      film: { enabled: false },
      crop: { quarterTurns: 1, angle: -3.56, left: 0.08, top: 0.0766, right: 0.93, bottom: 0.95 },
      masks: [{
        adjustments: { exposure: 0.8, clarity: 30 },
        comps: [
          { kind: 'brush', strokes: [{ size: 12, feather: 50, pts: [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.25 }, { x: 0.9, y: 0.2 }] }] },
          { kind: 'linear', a: { x: 0.5, y: 1 }, b: { x: 0.5, y: 0.7 } },
        ],
      }],
    }),
    golden('canon.cr2', 'mask-turn-crop-off', {
      requestVersion: 5,
      film: { enabled: false },
      crop: { enabled: false, quarterTurns: 1, left: 0.2, right: 0.8 },
      masks: [{
        adjustments: { exposure: -0.9 },
        comps: [
          { kind: 'linear', a: { x: 0.5, y: 0 }, b: { x: 0.5, y: 0.35 } },
          { kind: 'radial', c: { x: 0.25, y: 0.75 }, rx: 0.15, ry: 0.1, angle: 20, feather: 30 },
        ],
      }],
    }),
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
