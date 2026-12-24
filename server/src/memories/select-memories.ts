import { sortBy } from 'lodash-es';
import { daysBetween } from 'src/memories/days.js';
import { AWAY_KM, distanceKm, type Point } from 'src/memories/familiar-places.js';
import { isAlreadyAbout, type MemoryHistory, type MemoryHistoryEntry } from 'src/memories/history.js';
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

const isRepeat = (candidate: MemoryCandidate, kind: MemoryKind, history: MemoryHistory, day: string) => {
  const isRecent = ({ shownOn }: MemoryHistoryEntry) => daysBetween(shownOn, day) < kind.repeatAfterDays;
  const last = history[candidate.key];
  return (
    (!!last && isRecent(last)) ||
    Object.values(history).some(
      (entry) =>
        isAlreadyAbout(entry, candidate, kind, day) ||
        (entry.kind === kind.name && isSamePlace(entry.place, candidate.place) && isRecent(entry)),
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

/** The cards to start showing on `context.target`, in lane order. */
export const selectMemories = async ({ context, kinds, history, active, onError }: SelectOptions) => {
  const day = context.target.toISODate();

  const ready: SelectedMemory[] = [];
  for (const kind of kinds) {
    try {
      for (const candidate of await kind.generate(context)) {
        if (isRepeat(candidate, kind, history, day) || !(await kind.passes(candidate, context))) {
          continue;
        }
        const picked = await context.picker.pick(candidate.photos, candidate.pick);
        if (picked) {
          ready.push({ kind, candidate, picked, rank: rankOf(kind, candidate, picked.photos) });
        }
      }
    } catch (error) {
      onError(kind, error);
    }
  }

  const selected: SelectedMemory[] = [];
  const spokenFor = Object.values(history).filter(({ covers }) => covers);
  for (const card of sortBy(ready, ({ rank }) => rank)) {
    const { kind, candidate, picked } = card;
    const better = selected.map(({ candidate }) => ({ shownOn: day, covers: candidate.covers }));
    if (kind.yieldsToCover && isCovered(candidate.photos, [...spokenFor, ...better], day)) {
      continue;
    }
    if (selected.some((other) => other.kind === kind && isSamePlace(other.candidate.place, candidate.place))) {
      continue;
    }
    // made on its first day, a recap would otherwise lose to any small card made earlier with some of its photos
    const others = kind.lane === MemoryLane.Recap ? [] : active;
    if ([...others, ...selected.map(({ picked }) => picked)].some((other) => overlaps(picked.assetIds, other))) {
      continue;
    }
    selected.push(card);
  }
  return selected;
};
