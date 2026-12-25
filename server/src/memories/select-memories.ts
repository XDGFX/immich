import { countBy, minBy, partition, pickBy, range, sortBy } from 'lodash-es';
import { createHash } from 'node:crypto';
import { daysOutOfSeason } from 'src/memories/anniversary.js';
import { addDays, daysBetween } from 'src/memories/days.js';
import { AWAY_KM, distanceKm, type Point } from 'src/memories/familiar-places.js';
import { withoutCompany } from 'src/memories/hidden-people.js';
import { isAlreadyAbout, isSameDays, type MemoryHistory, type MemoryHistoryEntry } from 'src/memories/history.js';
import {
  KINDS_ABOUT_DAYS,
  MIN_PHOTOS,
  MemoryLane,
  RANDOM_PICK_REPEAT_DAYS,
  RANDOM_PICK_REST_DAYS,
  YEARLY_REPEAT_DAYS,
  type MemoryCandidate,
  type MemoryContext,
  type MemoryKind,
  type MemoryKindName,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { countShowable, type PickedPhotos } from 'src/memories/photo-picker.js';

/** share of a card's own photos that, when another card has them, makes it a repeat of that card */
const OVERLAP = 0.5;
/** how long after a card appears its covered days stay spoken for */
const COVER_DAYS = 31;
/** cards on show every day, if the library has them; random picks make up for the dated cards that are missing */
export const LANE_SIZE = 5;
/** the shortest a random pick is on show, when several start together and must not end together */
const MIN_RANDOM_PICK_DAYS = 3;
/** how far a random pick keeps from the anniversary of its days, and from any other card about them */
export const APART_DAYS = 60;

/** A card made earlier that is on show now or later. */
export type ActiveMemory = {
  id: string;
  assetIds: string[];
  isSaved: boolean;
  /** undefined for a memory that isn't a ranked card, such as a birthday */
  rank?: number;
  kind?: string;
  title?: string;
  personId?: string;
  /** the year it is about */
  year?: number;
  /** first and last day on show */
  from: string;
  to: string;
};

type PreparedMemory = {
  kind: MemoryKind;
  candidate: MemoryCandidate;
  picked: PickedPhotos;
  /** lane position; the whole part is the lane and lower comes first */
  rank: number;
};

export type SelectedMemory = PreparedMemory & {
  /** ids of the cards made earlier that this one takes the place of */
  replaces: string[];
  /** ids of the random picks already on show that must end the day before this one starts */
  cutsShort: string[];
};

type SelectOptions = {
  context: MemoryContext;
  kinds: MemoryKind[];
  history: MemoryHistory;
  active: ActiveMemory[];
  onError: (kind: MemoryKind, error: unknown) => void;
};

/** Whether a card whose own key is no longer offered lives on in this one, as when two people are merged. */
const isSuccessor = (candidate: MemoryCandidate, { photos = [] }: MemoryHistoryEntry) =>
  isMostlyIn(
    photos,
    candidate.photos.map(({ id }) => id),
  );

const isRepeat = (
  candidate: MemoryCandidate,
  kind: MemoryKind,
  offered: Set<string>,
  recent: MemoryHistory,
  day: string,
) => {
  return (
    candidate.key in recent ||
    Object.entries(recent).some(
      ([key, entry]) =>
        isAlreadyAbout(entry, candidate, kind, day) ||
        (entry.kind === kind.name &&
          (isSameDays(entry.covers, candidate.covers) ||
            isSamePlace(entry.place, candidate.place) ||
            (kind.lane === MemoryLane.RandomPick && !offered.has(key) && isSuccessor(candidate, entry)))),
    )
  );
};

/** Whether a random pick would come too close to a dated card about the same days, or to another random pick. */
const isTooSoon = ({ covers }: MemoryCandidate, { target }: MemoryContext, recent: MemoryHistoryEntry[]) =>
  !!covers &&
  (daysOutOfSeason(covers, target) < APART_DAYS || recent.some((entry) => isSameDays(entry.covers, covers)));

/** How welcome a random pick is, the lowest first; undefined while it has to rest. */
enum Turn {
  Rested,
  /** back early, with other photos */
  Early,
  /** with mostly the photos it had last time, or that other cards had lately */
  Worn,
}

const turnOf = (last: MemoryHistoryEntry | undefined, day: string, hasOthers: (shown: Set<string>) => boolean) => {
  const age = last ? daysBetween(last.shownOn, day) : Infinity;
  if (age >= YEARLY_REPEAT_DAYS) {
    return Turn.Rested;
  }
  const isFresh = hasOthers(new Set(last!.photos));
  if (age >= RANDOM_PICK_REST_DAYS) {
    return isFresh ? Turn.Rested : Turn.Worn;
  }
  return isFresh ? Turn.Early : undefined;
};

/** The turn a card may have, going by all it could show. */
const likelyTurn = ({ key, photos }: MemoryCandidate, history: MemoryHistory, day: string) =>
  turnOf(history[key], day, (shown) => countShowable(photos.filter(({ id }) => !shown.has(id))) * 2 >= shown.size);

/** The turn it does have: its other photos may have been too poor or too alike to be picked, or lately on other cards. */
const turnOfPicked = ({ key }: MemoryCandidate, { assetIds }: PickedPhotos, history: MemoryHistory, day: string) => {
  const hasOthers = (shown: Set<string>) => assetIds.filter((id) => !shown.has(id)).length * 2 >= assetIds.length;
  const turn = turnOf(history[key], day, hasOthers);
  const lately = Object.values(history).filter(
    ({ shownOn }) => Math.abs(daysBetween(shownOn, day)) < RANDOM_PICK_REPEAT_DAYS,
  );
  const isWorn = !hasOthers(new Set(lately.flatMap(({ photos = [] }) => photos)));
  return turn !== undefined && isWorn ? Turn.Worn : turn;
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

/** Counts only the first card's own size, so that a small card never cancels a bigger one. */
const isMostlyIn = (assetIds: string[], other: string[]) => {
  const ids = new Set(other);
  return assetIds.length > 0 && assetIds.filter((id) => ids.has(id)).length >= OVERLAP * assetIds.length;
};

/** Whether a dated card should take the place of a lesser one, made before its photos had all arrived. */
const isReplacedBy = (other: ActiveMemory, { kind, candidate, rank }: PreparedMemory) =>
  kind.lane !== MemoryLane.RandomPick &&
  !other.isSaved &&
  other.rank !== undefined &&
  rank < other.rank &&
  isMostlyIn(
    other.assetIds,
    candidate.photos.map(({ id }) => id),
  );

const isRandomPick = ({ rank }: ActiveMemory) => rank !== undefined && Math.floor(rank) === MemoryLane.RandomPick;

const beauty = (photos: MemoryPhoto[]) =>
  photos.filter(({ isFavorite, rating }) => isFavorite || (rating ?? 0) >= 4).length / photos.length;

const rankOf = ({ lane }: MemoryKind, { rank }: MemoryCandidate, photos: MemoryPhoto[]) => {
  const score = 0.4 * rank.significance + 0.2 * rank.relevance + 0.2 * rank.surprise + 0.2 * beauty(photos);
  return Number((lane + 0.99 * (1 - Math.min(1, Math.max(0, score)))).toFixed(3));
};

type CardOnShow = Pick<ActiveMemory, 'kind' | 'title' | 'personId' | 'year' | 'to'>;

/** The last day for a random pick: as late as it may be, but on a day when no other card ends if there is one. */
const lastDayOf = (day: string, showDays: number, onShow: CardOnShow[]) => {
  const ending = countBy(onShow, ({ to }) => to);
  const days = range(showDays, Math.min(showDays, MIN_RANDOM_PICK_DAYS) - 1, -1).map((count) =>
    addDays(day, count - 1),
  );
  return minBy(days, (day) => ending[day] ?? 0)!;
};

const yearIn = ({ memoryAt }: MemoryCandidate) => memoryAt.getUTCFullYear();

const asOnShow = ({ name }: MemoryKind, candidate: MemoryCandidate, day: string): CardOnShow => ({
  kind: name,
  title: candidate.title,
  personId: candidate.personId,
  year: yearIn(candidate),
  to: addDays(candidate.showFrom?.toISODate() ?? day, candidate.showDays - 1),
});

/** Kinds that look much the same in the lane. One in neither list is a family of its own. */
const FAMILIES: MemoryKindName[][] = [
  ['trip', 'event', 'day_in', 'back_here', 'looking_back'],
  ['spotlight', 'person_year', 'through_the_years', 'you_two'],
];

export const familyOf = (kind?: string) => FAMILIES.find((names) => names.some((name) => name === kind))?.[0] ?? kind;

/** A shuffle that differs by user and day but not between runs. */
const drawOrder = ({ ownerId }: MemoryContext, day: string, key: string) =>
  createHash('sha1').update(`${ownerId}:${day}:${key}`).digest('hex');

const minPhotosOf = (kind: MemoryKind, candidate: MemoryCandidate) =>
  candidate.minPhotos ?? kind.minPhotos ?? MIN_PHOTOS;

/** Whether a card is worth picking photos for. */
export const meetsBar = async (kind: MemoryKind, candidate: MemoryCandidate, context: MemoryContext) =>
  countShowable(candidate.photos) >= minPhotosOf(kind, candidate) &&
  (!kind.passes || (await kind.passes(candidate, context)));

/** Drops cards about an outing with a hidden person. */
const withoutOutings = ({ name }: MemoryKind, candidates: MemoryCandidate[]) =>
  KINDS_ABOUT_DAYS.has(name)
    ? candidates.flatMap((candidate) => {
        const photos = withoutCompany(candidate.photos);
        return photos ? { ...candidate, photos } : [];
      })
    : candidates;

/** The cards to start showing on `context.target`, in lane order. */
export const selectMemories = async ({ context, kinds, history, active, onError }: SelectOptions) => {
  const day = context.target.toISODate();

  const [randomKinds, datedKinds] = partition(kinds, ({ lane }) => lane === MemoryLane.RandomPick);

  const candidatesOf = async (kind: MemoryKind) => {
    try {
      const candidates = withoutOutings(kind, await kind.generate(context));
      const offered = new Set(candidates.map(({ key }) => key));
      const recent = pickBy(history, ({ shownOn }) => daysBetween(shownOn, day) < kind.repeatAfterDays);
      return candidates.filter((candidate) => !isRepeat(candidate, kind, offered, recent, day));
    } catch (error) {
      onError(kind, error);
      return [];
    }
  };

  const pickPhotos = async (
    kind: MemoryKind,
    candidate: MemoryCandidate,
    seen?: ReadonlySet<string>[],
  ): Promise<PreparedMemory | undefined> => {
    const picked = await context.picker.pick(candidate.photos, { ...candidate.pick, seen });
    if (!picked || picked.photos.length < minPhotosOf(kind, candidate)) {
      return;
    }
    return { kind, candidate, picked, rank: rankOf(kind, candidate, picked.photos) };
  };

  const selected: SelectedMemory[] = [];
  const spokenFor = Object.values(history).filter(({ covers }) => covers);
  /** Adds a card, unless it would only repeat what is on show. */
  const trySelect = (card: PreparedMemory) => {
    const { kind, candidate, picked } = card;
    const better = selected.map(({ candidate }) => ({ shownOn: day, covers: candidate.covers }));
    if (kind.yieldsToCover && isCovered(candidate.photos, [...spokenFor, ...better], day)) {
      return false;
    }
    if (selected.some((other) => other.kind === kind && isSamePlace(other.candidate.place, candidate.place))) {
      return false;
    }

    const from = (candidate.showFrom ?? context.target).toISODate();
    const to = addDays(from, candidate.showDays - 1);
    // a recap is about a time and not its photos, so it neither yields to the cards on show nor replaces them
    const onShow = kind.lane === MemoryLane.Recap ? [] : active.filter((other) => other.from <= to && other.to >= from);
    const [replaced, kept] = partition(onShow, (other) => isReplacedBy(other, card));
    const isFiller = kind.lane === MemoryLane.RandomPick;
    // a random pick only fills a gap, so it never keeps a dated card away
    const others = [
      ...kept.filter((other) => isFiller || !isRandomPick(other)),
      ...selected.map(({ picked }) => picked),
    ];
    if (
      others.some(
        ({ assetIds }) => isMostlyIn(picked.assetIds, assetIds) || (isFiller && isMostlyIn(assetIds, picked.assetIds)),
      )
    ) {
      return false;
    }

    // deleting a random pick would also empty its place on the days before
    const [cutShort, removed] = partition(replaced, (other) => isRandomPick(other) && other.from < from);
    selected.push({ ...card, replaces: removed.map(({ id }) => id), cutsShort: cutShort.map(({ id }) => id) });
    return true;
  };

  const ready: PreparedMemory[] = [];
  for (const kind of datedKinds) {
    for (const candidate of await candidatesOf(kind)) {
      try {
        const card = (await meetsBar(kind, candidate, context)) && (await pickPhotos(kind, candidate));
        if (card) {
          ready.push(card);
        }
      } catch (error) {
        onError(kind, error);
      }
    }
  }
  for (const card of sortBy(ready, ({ rank }) => rank)) {
    trySelect(card);
  }

  /** Starts random picks until enough cards are on show, varying kinds, people and years. */
  const fillLane = async () => {
    const gone = new Set(selected.flatMap(({ replaces, cutsShort }) => [...replaces, ...cutsShort]));
    const onShow: CardOnShow[] = [
      ...active.filter(({ id, from, to }) => from <= day && day <= to && !gone.has(id)),
      ...selected.map(({ kind, candidate }) => asOnShow(kind, candidate, day)),
    ];
    if (randomKinds.length === 0 || onShow.length >= LANE_SIZE) {
      return;
    }

    const recent = Object.values(history).filter(
      ({ shownOn, covers }) => covers && Math.abs(daysBetween(shownOn, day)) < APART_DAYS,
    );
    let cards: { kind: MemoryKind; candidate: MemoryCandidate; turn: Turn; draw: string }[] = [];
    for (const kind of randomKinds) {
      for (const candidate of await candidatesOf(kind)) {
        const turn = likelyTurn(candidate, history, day);
        if (turn !== undefined && !isTooSoon(candidate, context, recent)) {
          cards.push({ kind, candidate, turn, draw: drawOrder(context, day, candidate.key) });
        }
      }
    }
    const seen = new Set(Object.values(history).flatMap(({ photos = [] }) => photos));

    while (cards.length > 0 && onShow.length < LANE_SIZE) {
      const next = sortBy(
        cards,
        ({ candidate }) => onShow.some(({ title }) => title === candidate.title),
        ({ turn }) => turn === Turn.Worn,
        ({ kind }) => onShow.filter((other) => familyOf(other.kind) === familyOf(kind.name)).length,
        ({ turn }) => turn,
        ({ candidate }) => onShow.filter(({ year }) => year === yearIn(candidate)).length,
        ({ candidate }) => history[candidate.key]?.shownOn ?? '',
        ({ draw }) => draw,
      )[0];
      const { kind, candidate } = next;
      cards = cards.filter((card) => card !== next);
      if (candidate.personId && onShow.some(({ personId }) => personId === candidate.personId)) {
        continue;
      }
      try {
        const card =
          (await meetsBar(kind, candidate, context)) &&
          (await pickPhotos(kind, candidate, [seen, new Set(history[candidate.key]?.photos)]));
        if (!card) {
          continue;
        }
        const turn = turnOfPicked(candidate, card.picked, history, day);
        if (turn === undefined) {
          continue;
        }
        if (turn > next.turn) {
          cards.push({ ...next, turn });
          continue;
        }
        const showDays = daysBetween(day, lastDayOf(day, candidate.showDays, onShow)) + 1;
        const shortened = { ...candidate, showDays };
        if (trySelect({ ...card, candidate: shortened })) {
          onShow.push(asOnShow(kind, shortened, day));
          for (const id of card.picked.assetIds) {
            seen.add(id);
          }
        }
      } catch (error) {
        onError(kind, error);
      }
    }
  };
  await fillLane();

  return sortBy(selected, ({ rank }) => rank);
};
