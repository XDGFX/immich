// Immich fork: which lens model a request's `lens` renders with (README.md, "Version 4: geometry"),
// from what the host gives: the original's own data (lens-builtin.mjs readLensData), the Adobe lens
// profile's numbers it was handed (lens-adobe.mjs), or a Lensfun lens it loaded. Never another:
// what a request names and the host lacks is refused.
import { adobeModel } from './lens-adobe.mjs'
import { builtInModel } from './lens-builtin.mjs'

/** A lens the host cannot render as asked: never replaced by another. */
export class LensUnavailableError extends Error {
  constructor(message) {
    super(message)
    this.name = 'LensUnavailableError'
    this.code = 'lens-unavailable'
  }
}

/**
 * The RadialModel for a parsed `lens`, or null for no correction. `decoded` is the decoded
 * original's size before its orientation; `lensData` what readLensData found; `adobe` the Adobe
 * profile's numbers (readLensProfileBlob) the host holds for the request's profile, if any;
 * `lensfun(maker, model, shot)` the host's Lensfun lens as a RadialModel, or null.
 */
export function lensModelFor(lens, { decoded, lensData = null, adobe = null, lensfun = null }) {
  const profile = lens.enabled ? lens.profile : null
  const shot = {
    width: decoded.width,
    height: decoded.height,
    focalLength: lensData?.focalLength ?? null,
    aperture: lensData?.aperture ?? null,
    distance: Number.isFinite(lensData?.distance) ? lensData.distance : null,
  }
  if (profile?.source === 'adobe') {
    if (!adobe) throw new LensUnavailableError(`No Adobe lens profile ${profile.file ?? profile.digest} for this original.`)
    return adobeModel(adobe, shot)
  }
  if (profile?.source === 'lensfun') {
    const model = lensfun?.(profile.maker, profile.model, shot) ?? null
    if (!model) throw new LensUnavailableError(`No Lensfun lens ${profile.maker} ${profile.model}.`)
    return model
  }
  if (lens.builtIn) {
    const model = builtInModel(lensData?.builtIn ?? null, decoded.width, decoded.height)
    if (!model) throw new LensUnavailableError('This original carries no built-in lens correction.')
    return model
  }
  return null
}
