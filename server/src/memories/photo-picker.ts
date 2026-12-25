import { groupBy, partition, sortBy, uniq } from 'lodash-es';
import type { Appeal } from 'src/memories/appeal.js';
import { chooseCover, darknessOf, glareOf } from 'src/memories/cover.js';
import { cosineSimilarity } from 'src/memories/embeddings.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import type { PaperworkCheck } from 'src/memories/paperwork.js';
import { bestOf, quality } from 'src/memories/quality.js';
import { stillsOf } from 'src/memories/stills.js';

const DEFAULT_LIMIT = 20;
const MOMENT_MS = 15 * 60 * 1000;
const BURST_MS = 10 * 1000;
/** without an embedding to compare, photos this close together count as the same */
const UNSEEN_DUPLICATE_MS = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** cosine distances, measured on `MEMORY_MODEL`; a change of model needs new ones */
const SAME_VIEW_DISTANCE = 0.12;
const SAME_PICTURE_DISTANCE = 0.05;
const PHOTOS_PER_VIDEO = 4;
/** the most photos looked at by embedding for one card, favourites aside */
const MAX_COMPARED = 1000;
/** a favourite is worth 3, and photos score from about 0 to 2 */
const APPEAL_WEIGHT = 1.5;
/** what a photo without an embedding is taken to be worth, about the middle of a library */
const UNKNOWN_APPEAL = 1.2;
/** little enough that a night sky still gets in */
const HARD_TO_SEE_PENALTY = 0.5;
/** the least a photo needs to be on a card, and to be there beside another of its group */
export const MIN_APPEAL = 0.7;
export const MIN_APPEAL_BESIDE = 1;

export type PickOptions = {
  limit?: number;
  /** picks are shared out evenly between groups; a group is a quarter-hour moment unless given */
  groupBy?: (photo: MemoryPhoto) => string;
  /** the most photos from any one group, whether or not they fill the card */
  atMost?: { count: number; groupBy: (photo: MemoryPhoto) => string }[];
  /** extra weight for a photo; being a favourite is worth 3 */
  prefer?: (photo: MemoryPhoto) => number;
  /** photos shown before, taken with their look-alikes only when the others don't fill the card; the last set goes last */
  seen?: ReadonlySet<string>[];
  /** texts about the card's subject, to prefer photos that look like it */
  about?: string[];
  /** the photos were already matched to the subject, so none is left out for its looks */
  isMatched?: boolean;
};

export type PickedPhotos = {
  /** oldest first */
  assetIds: string[];
  coverAssetId: string;
  photos: MemoryPhoto[];
};

export type PhotoPicker = {
  /** undefined when there is no photo fit for a cover */
  pick(photos: MemoryPhoto[], options?: PickOptions): Promise<PickedPhotos | undefined>;
  /** one photo for each distinct moment, near-duplicates removed */
  moments(photos: MemoryPhoto[]): Promise<MemoryPhoto[]>;
};

type Embeddings = Map<string, number[]>;

export const newPhotoPicker = (
  loadEmbeddings: (assetIds: string[]) => Promise<Embeddings>,
  loadPaperworkCheck: () => Promise<PaperworkCheck> = () => Promise.resolve(() => false),
  loadAppeal: () => Promise<Appeal | undefined> = () => Promise.resolve(undefined),
): PhotoPicker => ({
  async pick(photos, options = {}) {
    const limit = options.limit ?? DEFAULT_LIMIT;
    const ordered = sortByTime(photos);
    const seen = (options.seen ?? []).map((ids) => ordered.filter(({ id }) => ids.has(id)));
    const shortlist = shortlistOf(ordered);
    const embeddings = await loadEmbeddings(uniq([...shortlist, ...seen.flat()].map(({ id }) => id)));
    const isPaperwork = embeddings.size > 0 ? await loadPaperworkCheck() : () => false;
    const appeal = embeddings.size > 0 ? await loadAppeal() : undefined;
    const scoreOf = await appeal?.scorerFor(options.about);
    const appeals = new Map(scoreOf && [...embeddings].map(([id, embedding]) => [id, scoreOf(embedding)]));
    const appealOf = ({ id, look }: MemoryPhoto) => {
      const appeal = appeals.get(id);
      return appeal !== undefined && look
        ? appeal - HARD_TO_SEE_PENALTY * (darknessOf(look) + glareOf(look))
        : (appeal ?? UNKNOWN_APPEAL);
    };

    const worthShowing = shortlist.filter((photo) => {
      const embedding = embeddings.get(photo.id);
      return photo.isVideo || photo.isFavorite || !embedding || !isPaperwork(embedding);
    });
    const isGoodEnough = (photo: MemoryPhoto, isFirst: boolean) =>
      photo.isVideo ||
      photo.isFavorite ||
      !!options.isMatched ||
      !appeals.has(photo.id) ||
      appealOf(photo) >= (isFirst ? MIN_APPEAL : MIN_APPEAL_BESIDE);
    const prefer = (photo: MemoryPhoto) => (options.prefer?.(photo) ?? 0) + APPEAL_WEIGHT * appealOf(photo);
    const choice = { ...options, limit, prefer };
    const picked = trimVideos(choose(worthShowing, choice, { embeddings, seen, isGoodEnough }), choice);

    const cover = chooseCover(picked, prefer);
    if (!cover) {
      return;
    }

    return { assetIds: picked.map(({ id }) => id), coverAssetId: cover.id, photos: picked };
  },

  async moments(photos) {
    const ordered = sortBy(photos, ({ takenAt }) => takenAt.getTime());
    const moments = momentsOf(ordered);
    const shots = Object.values(groupBy(ordered, ({ id }) => moments.get(id))).map((group) => best(group, {})!);
    const embeddings = shots.length > 1 ? await loadEmbeddings(shots.map(({ id }) => id)) : new Map();

    const distinct: MemoryPhoto[] = [];
    for (const shot of shots) {
      if (distinct.every((other) => !isNearDuplicate(shot, other, embeddings))) {
        distinct.push(shot);
      }
    }
    return distinct;
  },
});

const best = (photos: MemoryPhoto[], { prefer }: PickOptions) => bestOf(photos, (photo) => quality(photo, prefer));

/** Labels photos, oldest first, with the quarter-hour they start or fall in. */
const momentsOf = (ordered: MemoryPhoto[]) => {
  const moments = new Map<string, string>();
  let start = -Infinity;
  for (const { id, takenAt } of ordered) {
    if (takenAt.getTime() - start >= MOMENT_MS) {
      start = takenAt.getTime();
    }
    moments.set(id, String(start));
  }
  return moments;
};

/** How many quarter-hour moments photos, oldest first, fall into. */
export const countMoments = (ordered: MemoryPhoto[]) => new Set(momentsOf(ordered).values()).size;

const countApart = (photos: MemoryPhoto[]) => {
  const duplicates = new Set<string>();
  let last = -Infinity;
  let count = 0;
  for (const { takenAt, duplicateId } of sortByTime(photos)) {
    if (takenAt.getTime() - last <= UNSEEN_DUPLICATE_MS || (duplicateId && duplicates.has(duplicateId))) {
      continue;
    }
    if (duplicateId) {
      duplicates.add(duplicateId);
    }
    last = takenAt.getTime();
    count++;
  }
  return count;
};

/** The most of these photos that a card could show. It loads nothing, so it can be asked of the whole library. */
export const countShowable = (photos: MemoryPhoto[]) => {
  const stills = countApart(stillsOf(photos));
  const videos = countApart(photos.filter(({ isVideo }) => isVideo));
  return stills + Math.min(videos, Math.floor(stills / PHOTOS_PER_VIDEO));
};

const isNearDuplicate = (a: MemoryPhoto, b: MemoryPhoto, embeddings: Embeddings) => {
  if (a.duplicateId && a.duplicateId === b.duplicateId) {
    return true;
  }

  const apart = Math.abs(a.takenAt.getTime() - b.takenAt.getTime());
  if (apart <= BURST_MS) {
    return true;
  }

  const [viewA, viewB] = [embeddings.get(a.id), embeddings.get(b.id)];
  if (!viewA || !viewB) {
    return apart <= UNSEEN_DUPLICATE_MS;
  }

  return 1 - cosineSimilarity(viewA, viewB) < (apart <= HOUR_MS ? SAME_VIEW_DISTANCE : SAME_PICTURE_DISTANCE);
};

/** All the photos, oldest first, or the favourites and an even spread of the others when there are too many. */
const shortlistOf = (ordered: MemoryPhoto[]) => {
  if (ordered.length <= MAX_COMPARED) {
    return ordered;
  }
  const [favourites, others] = partition(ordered, ({ isFavorite }) => isFavorite);
  return sortByTime([...favourites, ...spread(others, Math.min(others.length, MAX_COMPARED), {})]);
};

/** Splits the groups into `count` even runs and takes the best photo of each. */
const spread = (photos: MemoryPhoto[], count: number, options: PickOptions) =>
  Array.from({ length: count }, (_, index) =>
    best(
      photos.slice(Math.floor((index * photos.length) / count), Math.floor(((index + 1) * photos.length) / count)),
      options,
    )!,
  );

const choose = (
  ordered: MemoryPhoto[],
  options: PickOptions & { limit: number },
  {
    embeddings,
    seen,
    isGoodEnough,
  }: {
    embeddings: Embeddings;
    seen: MemoryPhoto[][];
    isGoodEnough: (photo: MemoryPhoto, isFirst: boolean) => boolean;
  },
) => {
  const { limit, atMost = [] } = options;
  const moments = options.groupBy ? undefined : momentsOf(ordered);
  const groupOf = (photo: MemoryPhoto) => (options.groupBy ? options.groupBy(photo) : moments!.get(photo.id)!);
  const maxVideos = Math.floor(limit / (PHOTOS_PER_VIDEO + 1));

  const chosen: MemoryPhoto[] = [];
  const chosenPerGroup = new Map<string, number>();
  let videos = 0;
  const isFull = (photo: MemoryPhoto) =>
    (photo.isVideo && videos >= maxVideos) ||
    atMost.some(({ count, groupBy }) => {
      const group = groupBy(photo);
      return chosen.filter((other) => groupBy(other) === group).length >= count;
    });

  const staleness = (photo: MemoryPhoto) =>
    seen.findLastIndex((shown) => shown.some((other) => isNearDuplicate(photo, other, embeddings)));
  const byStaleness = sortBy(Object.entries(groupBy(ordered, staleness)), ([level]) => Number(level));
  const tiers = byStaleness.flatMap(([, photos]) => partition(photos, ({ isFavorite }) => isFavorite));
  for (const tier of tiers) {
    let remaining = tier;
    while (chosen.length < limit) {
      remaining = remaining.filter(
        (photo) =>
          !isFull(photo) &&
          isGoodEnough(photo, !chosenPerGroup.has(groupOf(photo))) &&
          chosen.every((other) => other.id !== photo.id && !isNearDuplicate(photo, other, embeddings)),
      );
      if (remaining.length === 0) {
        break;
      }

      const groups = new Map(Object.entries(groupBy(remaining, groupOf)));
      const fewest = Math.min(...groups.keys().map((group) => chosenPerGroup.get(group) ?? 0));
      const next = [...groups]
        .filter(([group]) => (chosenPerGroup.get(group) ?? 0) === fewest)
        .map(([, group]) => best(group, options)!);
      const slots = limit - chosen.length;
      const round = next.length > slots ? spread(sortByTime(next), slots, options) : next;

      for (const photo of round) {
        if (isFull(photo)) {
          continue;
        }
        if (chosen.some((other) => isNearDuplicate(photo, other, embeddings))) {
          continue;
        }
        chosen.push(photo);
        videos += photo.isVideo ? 1 : 0;
        chosenPerGroup.set(groupOf(photo), (chosenPerGroup.get(groupOf(photo)) ?? 0) + 1);
      }
    }
  }

  return sortByTime(chosen);
};

const sortByTime = (photos: MemoryPhoto[]) => sortBy(photos, ({ takenAt }) => takenAt.getTime());

const trimVideos = (picked: MemoryPhoto[], options: PickOptions) => {
  const videos = picked.filter(({ isVideo }) => isVideo);
  const allowed = Math.floor((picked.length - videos.length) / PHOTOS_PER_VIDEO);
  const kept = new Set(
    sortBy(videos, (video) => -quality(video, options.prefer))
      .slice(0, allowed)
      .map(({ id }) => id),
  );
  return picked.filter(({ id, isVideo }) => !isVideo || kept.has(id));
};
