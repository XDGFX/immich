// Immich fork: a presented frame's scope sample arrives after the frame (engine API 10), and a late
// one can arrive after a newer frame's: the scopes take a sample only if it is newer than the last
// they took, with the wholeness of the frame it was read from.

/** How many frames' wholeness is kept while their samples are on the way. */
const KEPT = 16;

export class ScopeSamples {
  #last = 0;
  #whole = new Map<number, boolean>();

  /** A presented frame, by its sample's tag: `whole` is whether it shows the whole frame (not crop mode). */
  frame(tag: number, whole: boolean) {
    this.#whole.set(tag, whole);
    for (const kept of this.#whole.keys()) {
      if (this.#whole.size <= KEPT) {
        break;
      }
      this.#whole.delete(kept);
    }
  }

  /** The sample for `tag` if it is newer than the last taken: its frame's wholeness; else nothing. */
  take(tag: number): { whole: boolean } | undefined {
    if (tag <= this.#last) {
      return undefined;
    }
    this.#last = tag;
    const whole = this.#whole.get(tag) ?? true;
    for (const kept of this.#whole.keys()) {
      if (kept <= tag) {
        this.#whole.delete(kept);
      }
    }
    return { whole };
  }
}
