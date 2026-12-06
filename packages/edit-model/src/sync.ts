// Sync: copying all or part of one original's edit onto others in a shoot. The checklist's tree and
// the merge: ticked parts of the source replace the target's, and every other part is kept.
import { PART_NAMES, PART_SCHEMAS, type Edit, type PartName } from './edit.js';

/** The film's leaves: each copies its own field; the stock carries the film's switch with it. */
export const FILM_LEAVES = ['film.stock', 'film.strength', 'film.grain', 'film.halation'] as const;
export type FilmLeaf = (typeof FILM_LEAVES)[number];

/** Masks are a part of the checklist before they are a part of the edit: until then they copy nothing. */
export type SyncLeaf = FilmLeaf | Exclude<PartName, 'film'> | 'masks';
export type SyncNode = { key: PartName | 'masks'; leaves: readonly SyncLeaf[] };

const FILM_FIELDS: Record<FilmLeaf, readonly string[]> = {
  'film.stock': ['enabled', 'stock'],
  'film.strength': ['strength'],
  'film.grain': ['grain'],
  'film.halation': ['halation'],
};

/** Parts that rarely carry from one frame to the next: unticked until the last choice is remembered. */
export const SYNC_UNTICKED: readonly SyncLeaf[] = ['crop', 'masks'];

/**
 * The checklist, in the order the dialog shows it: the film by its fields, every other part of the
 * edit in engine order, then masks and crop.
 */
export const SYNC_TREE: readonly SyncNode[] = [
  { key: 'film', leaves: FILM_LEAVES },
  ...PART_NAMES.filter((name) => name !== 'film' && name !== 'crop' && (name as string) !== 'masks').map(
    (name) => ({ key: name, leaves: [name as SyncLeaf] }),
  ),
  { key: 'masks', leaves: ['masks'] },
  { key: 'crop', leaves: ['crop'] },
];

export const SYNC_LEAVES: readonly SyncLeaf[] = SYNC_TREE.flatMap((node) => node.leaves);

export const defaultSyncLeaves = (): SyncLeaf[] => SYNC_LEAVES.filter((leaf) => !SYNC_UNTICKED.includes(leaf));

export const isSyncLeaf = (value: string): value is SyncLeaf => (SYNC_LEAVES as readonly string[]).includes(value);

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * The target's edit with the source's ticked parts in place of its own, as a new edit `id`. The
 * target's other parts, name and Lightroom origin are kept; the process version is the source's,
 * whose look is being copied.
 */
export const syncMerge = (
  source: Edit,
  target: Edit,
  leaves: Iterable<SyncLeaf>,
  { id, name }: { id: string; name?: string },
): Edit => {
  const merged = copy(target);
  const parts = merged.parts as Record<string, Record<string, unknown>>;
  const from = source.parts as Record<string, Record<string, unknown>>;
  for (const leaf of new Set(leaves)) {
    if (leaf in FILM_FIELDS) {
      for (const field of FILM_FIELDS[leaf as FilmLeaf]) {
        parts.film[field] = from.film[field];
      }
    } else if (leaf in PART_SCHEMAS || leaf in from) {
      if (from[leaf] !== undefined) {
        parts[leaf] = copy(from[leaf]);
      }
    }
  }
  return { ...merged, id, name: name ?? target.name, processVersion: source.processVersion };
};
