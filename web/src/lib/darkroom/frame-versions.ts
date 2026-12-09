// Immich fork: the preview never draws an older edit over a newer one. Each request takes the next
// version; a frame is drawn only if its version is newer than the last drawn. The preview renderer
// keeps one frame in flight and only the latest request, so this holds today without it: it is the
// guard for any path that could hand back frames out of order.

export class FrameVersions {
  #issued = 0;
  #drawn = 0;

  /** The version for the next request. */
  next() {
    this.#issued += 1;
    return this.#issued;
  }

  /** Whether a frame of this version may be drawn: true, and remembered, only if newer than the last drawn. */
  draw(version: number) {
    if (version <= this.#drawn) {
      return false;
    }
    this.#drawn = version;
    return true;
  }
}
