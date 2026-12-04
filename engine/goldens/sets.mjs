// The golden set of each process version: which originals (engine/fixtures/manifest.json), with
// which edits, at what size. A request is what Fotufilm's editor sends a native host: its default
// edit with the film chosen (the edit the browser engine renders, engine/web/immich-engine.js
// filmEdit) and the film settings drawn from it, as profile-settings.js does for a default edit.
import { defaultEdit } from '../fotufilm/web/src/editor-state.js'

const MAX_EDGE = 1024
const ORIGINALS = ['pixel10.dng', 'pixel10-ultrahdr.jpg', 'dji.dng', 'gh5.rw2', 'd3200.nef', 'gh5.jpg', 'canon.cr2']

export const filmRequest = (edit) => ({
  edit,
  profileRequest: {
    controls: {},
    format: edit.format,
    medium: edit.medium,
    filters: edit.filters,
    filterMetering: edit.filterMetering,
  },
})

export async function goldenSet(processVersion) {
  if (processVersion !== 1) throw new Error(`No golden set for process version ${processVersion}.`)
  const golden = (original, stock) => ({
    file: `${original.replace(/\./g, '-')}--${stock ?? 'no-film'}.png`,
    original,
    maxEdge: MAX_EDGE,
    request: filmRequest(defaultEdit(stock)),
  })
  return [
    ...ORIGINALS.map((original) => golden(original, 'portra400')),
    // A black-and-white film and a slide film, through other kernels. Film off is not in the
    // set: Fotufilm's Linux host develops no film only on a GPU developer.
    golden('gh5.rw2', 'trix400'),
    golden('pixel10.dng', 'velvia50'),
  ]
}
