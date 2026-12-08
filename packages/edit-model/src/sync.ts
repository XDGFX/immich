// Sync: copying all or part of one original's edit onto others in a shoot. The checklist's tree and
// the merge: ticked parts of the source replace the target's, and every other part is kept.
import { PART_NAMES, PART_SCHEMAS, type CropPart, type Edit, type PartName } from './edit.js';
import { carryLens, type OriginalLens } from './lens.js';
import { syncMasks, type PhotoFrame } from './mask-frame.js';
import type { PhotoSize } from './masks.js';

/** The film's leaves: each copies its own fields; the stock carries the film's switch and paper with it. */
export const FILM_LEAVES = ['film.stock', 'film.strength', 'film.development', 'film.grain', 'film.halation'] as const;
export type FilmLeaf = (typeof FILM_LEAVES)[number];

export type SyncLeaf = FilmLeaf | Exclude<PartName, 'film'> | 'masks';
export type SyncNode = { key: PartName | 'masks'; leaves: readonly SyncLeaf[] };

const FILM_FIELDS: Record<FilmLeaf, readonly string[]> = {
  'film.stock': ['enabled', 'stock', 'medium'],
  'film.strength': ['strength'],
  'film.development': ['push', 'bleach', 'expired'],
  'film.grain': ['grain', 'grainModel', 'grainMottle', 'grainSize', 'colourGrain'],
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
  ...PART_NAMES.filter((name) => name !== 'film' && name !== 'crop').map((name) => ({
    key: name,
    leaves: [name as SyncLeaf],
  })),
  { key: 'masks', leaves: ['masks'] },
  { key: 'crop', leaves: ['crop'] },
];

export const SYNC_LEAVES: readonly SyncLeaf[] = SYNC_TREE.flatMap((node) => node.leaves);

export const defaultSyncLeaves = (): SyncLeaf[] => SYNC_LEAVES.filter((leaf) => !SYNC_UNTICKED.includes(leaf));

export const isSyncLeaf = (value: string): value is SyncLeaf => (SYNC_LEAVES as readonly string[]).includes(value);

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** What sync needs to know of a photograph to carry a lens choice and masks to or from it. */
export type SyncPhoto = {
  /** What immich-render says of its lens (`GET /original`); null when unknown. */
  lens: OriginalLens | null;
  /** The photograph's size as the engine decodes it, before any turn of the crop's; null when unknown. */
  size: PhotoSize | null;
};

const frameOf = (crop: CropPart, size: PhotoSize): PhotoFrame => ({
  crop: { enabled: true, ...crop },
  photo: crop.quarterTurns % 2 === 1 ? { width: size.height, height: size.width } : size,
});

/**
 * The target's edit with the source's ticked parts in place of its own, as a new edit `id`. The
 * target's other parts, name, Lightroom origin and process version are kept (ADR 0002: an edit's
 * process version changes only when someone chooses). Two parts are not plain copies. The lens keeps
 * what was set by hand and chooses again for the target's own lens (`carryLens`); the masks land at
 * the same place relative to each photo's frame (`syncMasks`), the target's frame being the one it
 * has after this merge. `photos` is each photograph as the engine sees it: without it the lens and
 * the masks are copied as they are, which is right only for two photographs alike.
 */
export const syncMerge = (
  source: Edit,
  target: Edit,
  leaves: Iterable<SyncLeaf>,
  { id, name, photos }: { id: string; name?: string; photos?: { source: SyncPhoto; target: SyncPhoto } },
): Edit => {
  const merged = copy(target);
  const parts = merged.parts as unknown as Record<string, Record<string, unknown>>;
  const from = source.parts as unknown as Record<string, Record<string, unknown>>;
  const ticked = new Set(leaves);
  for (const leaf of ticked) {
    if (leaf in FILM_FIELDS) {
      for (const field of FILM_FIELDS[leaf as FilmLeaf]) {
        parts.film[field] = from.film[field];
      }
    } else if (leaf in PART_SCHEMAS) {
      parts[leaf] = copy(from[leaf]);
    }
  }
  if (ticked.has('lens') && photos) {
    merged.parts.lens = carryLens(source.parts.lens, photos.source.lens, photos.target.lens);
  }
  if (ticked.has('masks')) {
    const { source: a, target: b } = photos ?? {};
    merged.parts.masks =
      a?.size && b?.size
        ? syncMasks(source.parts.masks, frameOf(source.parts.crop, a.size), frameOf(merged.parts.crop, b.size))
        : copy(source.parts.masks);
  }
  return { ...merged, id, name: name ?? target.name };
};
