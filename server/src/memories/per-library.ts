import type { MemoryLibrary } from 'src/memories/memory-kind.js';

/** Does the work once for each library, as every day of a run and several kinds ask for the same. */
export const perLibrary = <T extends NonNullable<unknown>, Rest extends unknown[]>(
  work: (library: MemoryLibrary, ...rest: Rest) => T,
) => {
  const results = new WeakMap<MemoryLibrary, T>();
  return (library: MemoryLibrary, ...rest: Rest) => {
    let result = results.get(library);
    if (!result) {
      result = work(library, ...rest);
      results.set(library, result);
    }
    return result;
  };
};
