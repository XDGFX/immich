import { isAlreadyAbout, type MemoryHistory } from 'src/memories/history.js';
import type { MemoryContext, MemoryKind } from 'src/memories/memory-kind.js';

type RenameOptions = {
  context: MemoryContext;
  kinds: MemoryKind[];
  history: MemoryHistory;
  onError: (kind: MemoryKind, error: unknown) => void;
};

/** New titles for cards made before the user named what they show. */
export const findRenames = async ({ context, kinds, history, onError }: RenameOptions) => {
  const day = context.target.toISODate();
  const renames: { memoryId: string; title: string }[] = [];
  for (const kind of kinds) {
    if (!kind.renames) {
      continue;
    }
    try {
      for (const candidate of await kind.generate(context)) {
        for (const entry of Object.values(history)) {
          if (entry.memoryId && isAlreadyAbout(entry, candidate, kind, day)) {
            renames.push({ memoryId: entry.memoryId, title: candidate.title });
          }
        }
      }
    } catch (error) {
      onError(kind, error);
    }
  }
  return renames;
};
