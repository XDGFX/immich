// Immich fork: Lensfun's converted data (engine/tools/lensfun) as immich-render reads it, from the
// folder the image ships (IMMICH_RENDER_LENSFUN): the index and cameras once, each maker's lenses on
// first use. No folder means no Lensfun lens is offered or rendered.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { findLensfunCamera, lensfunMakers, lensfunModel, matchLensfun } from '../request/lens-lensfun.mjs'

export function createLensfunStore(folder) {
  let loaded = null
  const makers = new Map()
  const json = async (path) => JSON.parse(await readFile(join(folder, path), 'utf8'))
  const base = () =>
    (loaded ??= Promise.all([json('index.json'), json('cameras.json')])
      .then(([index, cameras]) => ({ index, cameras }))
      .catch(() => null))
  const lensesOf = async (index, maker) => {
    const entry = index.makers.find((m) => m.maker === maker)
    if (!entry) return []
    if (!makers.has(maker)) makers.set(maker, json(entry.file).then((file) => file.lenses ?? file).catch(() => []))
    return makers.get(maker)
  }
  return {
    /** The Lensfun lenses that match an original, best first: [{ maker, model, matches }]. */
    async matching({ cameraMake, cameraModel, lensMake, lensModel }) {
      const data = await base()
      if (!data) return []
      const found = []
      for (const maker of lensfunMakers(data.index, data.cameras, { cameraMake, cameraModel, lensMake, lensModel }))
        found.push(...matchLensfun(await lensesOf(data.index, maker), data.cameras, { cameraMake, cameraModel, lensModel }))
      return found.map((lens) => ({ maker: lens.maker, model: lens.model, matches: true }))
    },
    /**
     * A function for lens.mjs lensModelFor: Lensfun's lens `maker` `model` on this original's camera
     * as a RadialModel, or null when there is no such lens or it has nothing for this shot.
     */
    async modelFor({ cameraMake, cameraModel }, maker, model) {
      const data = await base()
      if (!data) return null
      const lens = (await lensesOf(data.index, maker)).find((l) => l.maker === maker && l.model === model)
      if (!lens) return null
      const camera = findLensfunCamera(data.cameras, { cameraMake, cameraModel })
      return (_maker, _model, shot) => lensfunModel(lens, camera, shot)
    },
  }
}
