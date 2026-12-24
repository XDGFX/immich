import { partition, range, sortBy } from 'lodash-es';
import { createHash } from 'node:crypto';
import { addDays, daysBetween } from 'src/memories/days.js';
import { AWAY_KM, distanceKm, type Point } from 'src/memories/familiar-places.js';
import { historyEntry, isAlreadyAbout, type MemoryHistory, type MemoryHistoryEntry } from 'src/memories/history.js';
import {
  MemoryLane,
  type MemoryCandidate,
  type MemoryContext,
  type MemoryKind,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import type { PickedPhotos } from 'src/memories/photo-picker.js';

/** share of the smaller card's photos that makes two cards the same */
const OVERLAP = 0.5;
/** how long after a card appears its covered days stay spoken for */
const COVER_DAYS = 31;
/** random picks on show on any one day */
const MAX_RANDOM_PICKS = 2;

/** A card already on show during the days a new one would be. */
export type ActiveMemory = { assetIds: string[] };

export type SelectedMemory = {
  kind: MemoryKind;
  candidate: MemoryCandidate;
  picked: PickedPhotos;
  /** lane position; the whole part is the lane and lower comes first */
  rank: number;
};

type SelectOptions = {
  context: MemoryContext;
  kinds: MemoryKind[];
  history: MemoryHistory;
  active: ActiveMemory[];
  onError: (kind: MemoryKind, error: unknown) => void;
};

/** Whether a card whose own key is no longer offered lives on in this one, as when two people are merged. */
const isSuccessor = (candidate: MemoryCandidate, { randomPhotos = [] }: MemoryHistoryEntry) => {
  const ids = new Set(candidate.photos.map(({ id }) => id));
  return randomPhotos.length > 0 && randomPhotos.filter((id) => ids.has(id)).length >= OVERLAP * randomPhotos.length;
};

const isRepeat = (
  candidate: MemoryCandidate,
  kind: MemoryKind,
  offered: Set<string>,
  history: MemoryHistory,
  day: string,
) => {
  const isRecent = ({ shownOn }: MemoryHistoryEntry) => daysBetween(shownOn, day) < kind.repeatAfterDays;
  const last = history[candidate.key];
  return (
    (!!last && isRecent(last)) ||
    Object.entries(history).some(
      ([key, entry]) =>
        isAlreadyAbout(entry, candidate, kind, day) ||
        (entry.kind === kind.name &&
          isRecent(entry) &&
          (isSamePlace(entry.place, candidate.place) || (!offered.has(key) && isSuccessor(candidate, entry)))),
    )
  );
};

const isSamePlace = (a?: Point, b?: Point) => !!a && !!b && distanceKm(a, b) <= AWAY_KM;

const isCovered = (photos: MemoryPhoto[], entries: Pick<MemoryHistoryEntry, 'shownOn' | 'covers'>[], day: string) =>
  entries.some(({ shownOn, covers }) => {
    const age = daysBetween(shownOn, day);
    return (
      covers &&
      age >= 0 &&
      age < COVER_DAYS &&
      photos.every(({ day }) => covers.some(({ from, to }) => day >= from && day <= to))
    );
  });

const overlaps = (assetIds: string[], other: ActiveMemory) => {
  const ids = new Set(assetIds);
  const shared = other.assetIds.filter((id) => ids.has(id)).length;
  return shared > 0 && shared >= OVERLAP * Math.min(assetIds.length, other.assetIds.length);
};

const beauty = (photos: MemoryPhoto[]) =>
  photos.filter(({ isFavorite, rating }) => isFavorite || (rating ?? 0) >= 4).length / photos.length;

const rankOf = ({ lane }: MemoryKind, { rank }: MemoryCandidate, photos: MemoryPhoto[]) => {
  const score = 0.4 * rank.significance + 0.2 * rank.relevance + 0.2 * rank.surprise + 0.2 * beauty(photos);
  return Number((lane + 0.99 * (1 - Math.min(1, Math.max(0, score)))).toFixed(3));
};

/** Counted from the history, so a card the user deleted still holds its place and re-runs add no more. */
const randomPicksOn = (day: string, history: MemoryHistory) =>
  Object.values(history).filter(({ shownOn, randomUntil }) => randomUntil && shownOn <= day && day <= randomUntil)
    .length;

/** A shuffle that differs by user and day but not between runs. */
const drawOrder = ({ ownerId }: MemoryContext, day: string, key: string) =>
  createHash('sha1').update(`${ownerId}:${day}:${key}`).digest('hex');

/** The cards to start showing on `context.target`, in lane order. */
export const selectMemories = async ({ context, kinds, history, active, onError }: SelectOptions) => {
  const day = context.target.toISODate();

  const [randomKinds, datedKinds] = partition(kinds, ({ lane }) => lane === MemoryLane.RandomPick);

  const candidatesOf = async (kind: MemoryKind) => {
    try {
      const candidates = await kind.generate(context);
      const offered = new Set(candidates.map(({ key }) => key));
      return candidates.filter((candidate) => !isRepeat(candidate, kind, offered, history, day));
    } catch (error) {
      onError(kind, error);
      return [];
    }
  };

  const prepare = async (kind: MemoryKind, candidate: MemoryCandidate): Promise<SelectedMemory | undefined> => {
    try {
      if (!(await kind.passes(candidate, context))) {
        return;
      }
      const picked = await context.picker.pick(candidate.photos, candidate.pick);
      return picked && { kind, candidate, picked, rank: rankOf(kind, candidate, picked.photos) };
    } catch (error) {
      onError(kind, error);
    }
  };

  const selected: SelectedMemory[] = [];
  const spokenFor = Object.values(history).filter(({ covers }) => covers);
  const isFree = ({ kind, candidate, picked }: SelectedMemory) => {
    const better = selected.map(({ candidate }) => ({ shownOn: day, covers: candidate.covers }));
    if (kind.yieldsToCover && isCovered(candidate.photos, [...spokenFor, ...better], day)) {
      return false;
    }
    if (selected.some((other) => other.kind === kind && isSamePlace(other.candidate.place, candidate.place))) {
      return false;
    }
    // made on its first day, a recap would otherwise lose to any small card made earlier with some of its photos
    const others = kind.lane === MemoryLane.Recap ? [] : active;
    return [...others, ...selected.map(({ picked }) => picked)].every((other) => !overlaps(picked.assetIds, other));
  };

  const ready: SelectedMemory[] = [];
  for (const kind of datedKinds) {
    for (const candidate of await candidatesOf(kind)) {
      const card = await prepare(kind, candidate);
      if (card) {
        ready.push(card);
      }
    }
  }
  for (const card of sortBy(ready, ({ rank }) => rank)) {
    if (isFree(card)) {
      selected.push(card);
    }
  }

  const remembered = { ...history };
  const hasRoom = (showDays: number) =>
    range(showDays).every((offset) => randomPicksOn(addDays(day, offset), remembered) < MAX_RANDOM_PICKS);

  const draw: { kind: MemoryKind; candidate: MemoryCandidate }[] = [];
  if (hasRoom(1)) {
    for (const kind of randomKinds) {
      for (const candidate of await candidatesOf(kind)) {
        draw.push({ kind, candidate });
      }
    }
  }
  for (const { kind, candidate } of sortBy(draw, ({ candidate }) => drawOrder(context, day, candidate.key))) {
    if (!hasRoom(candidate.showDays)) {
      continue;
    }
    const card = await prepare(kind, candidate);
    if (!card || !isFree(card)) {
      continue;
    }
    selected.push(card);
    remembered[candidate.key] = historyEntry(kind, candidate, day, card.picked.assetIds);
  }

  return sortBy(selected, ({ rank }) => rank);
};
