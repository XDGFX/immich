// Immich fork: the browser engine's camera profiles (engine/request/README.md, "The browser
// bundle"): which blobs an opened original has been given, and its one profiled copy. Applying a
// blob is handed in (immich-engine.js runs it in a worker), so this module has no browser-only
// imports and is tested in Node (camera-profiles.test.mjs).
import { CAMERA_PROFILES } from '../request/engine-request.mjs'

/**
 * A camera profile the engine cannot render. `code` is 'profile-unavailable' (no blob was set for
 * that profile on this original, or the original is not a camera raw) or 'profile-invalid' (the
 * blob was refused, `message` says why). The engine never falls back to Camera default.
 */
export class CameraProfileError extends Error {
  constructor(code, profile, message) {
    super(message)
    this.name = 'CameraProfileError'
    this.code = code
    this.profile = profile
  }
}

/**
 * The profiles of opened originals. `applyProfile(image, name, blob)` resolves to the original read
 * through the blob, or rejects (with a CameraProfileError 'profile-invalid' when the blob is refused).
 */
export function createCameraProfiles(applyProfile) {
  const profiles = new WeakMap()
  return {
    /**
     * Gives an opened original the blob immich-render's `GET /profile` served for it and `name`.
     * Throws a CameraProfileError for a name the engine does not know or an original that is not a
     * colour camera raw as the native development decodes it (float scene light, with the camera
     * matrix and neutral the profile reads). Setting a blob again replaces it.
     */
    set(image, name, blob) {
      if (!CAMERA_PROFILES.includes(name))
        throw new CameraProfileError('profile-unavailable', name, `${name} is not one of ${CAMERA_PROFILES.join(', ')}.`)
      if (!image?.raw || image.raw.colors !== 3 || !(image.raw.data instanceof Float32Array) || !image.cameraColour)
        throw new CameraProfileError('profile-unavailable', name, 'Only a colour camera raw takes a camera profile.')
      const bytes =
        blob instanceof ArrayBuffer
          ? blob.slice(0)
          : ArrayBuffer.isView(blob)
            ? blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength)
            : null
      if (!bytes) throw new TypeError('The camera profile blob must be an ArrayBuffer or a typed array.')
      const entry = profiles.get(image) ?? { blobs: new Map(), profiled: null }
      entry.blobs.set(name, bytes)
      if (entry.profiled?.name === name) entry.profiled = null
      profiles.set(image, entry)
    },
    /** The original read through its `name` blob; rejects with a CameraProfileError when it has none. */
    profiled(image, name) {
      const entry = profiles.get(image)
      const blob = entry?.blobs.get(name)
      if (!blob)
        return Promise.reject(
          new CameraProfileError('profile-unavailable', name, `No ${name} blob is set for this original (setCameraProfile).`),
        )
      // One profiled copy at a time: a full-size raw's samples are hundreds of megabytes.
      if (entry.profiled?.name !== name) entry.profiled = { name, image: applyProfile(image, name, blob) }
      const pending = entry.profiled.image
      pending.catch(() => entry.profiled?.image === pending && (entry.profiled = null))
      return pending
    },
  }
}
