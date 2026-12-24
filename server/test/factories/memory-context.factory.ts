import { DateTime } from 'luxon';
import { addDays } from 'src/memories/days.js';
import { findFamiliarPlaces } from 'src/memories/familiar-places.js';
import { historyEntry, type MemoryHistory } from 'src/memories/history.js';
import type {
  MemoryAlbum,
  MemoryCandidate,
  MemoryContext,
  MemoryKind,
  MemoryLane,
  MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { newPhotoPicker } from 'src/memories/photo-picker.js';
import { meetsBar, selectMemories, type ActiveMemory } from 'src/memories/select-memories.js';
import { newUuid } from 'test/small.factory.js';

export const memoryDay = (day: string) => DateTime.fromISO(day, { zone: 'utc' }) as DateTime<true>;

/** `count` days in a row */
export const daysFrom = (from: string, count: number) =>
  Array.from({ length: count }, (_, index) => memoryDay(from).plus({ days: index }).toISODate());

/** a context over the given photos, with no embeddings; a kind that needs a repository passes its own */
export const memoryContext = (
  day: string,
  photos: MemoryPhoto[],
  {
    albums = [],
    accountHolderId,
    ...overrides
  }: Partial<MemoryContext> & { albums?: MemoryAlbum[]; accountHolderId?: string } = {},
): MemoryContext => {
  const ordered = [...photos].sort((a, b) => a.takenAt.getTime() - b.takenAt.getTime());
  return {
    ownerId: 'owner',
    target: memoryDay(day),
    library: { photos: ordered, albums, accountHolderId, familiarPlaces: findFamiliarPlaces(ordered) },
    picker: newPhotoPicker(() => Promise.resolve(new Map())),
    repositories: {} as MemoryContext['repositories'],
    ...overrides,
  };
};

/** the cards of one kind that meet its bar */
export const memoryCards = async (kind: MemoryKind, context: MemoryContext) => {
  const cards: MemoryCandidate[] = [];
  for (const candidate of await kind.generate(context)) {
    if (await meetsBar(kind, candidate, context)) {
      cards.push(candidate);
    }
  }
  return cards;
};

/** the cards of one kind that would start showing, with their photos picked */
export const selectedMemories = (kind: MemoryKind, context: MemoryContext, history: MemoryHistory = {}) =>
  selectMemories({
    context,
    kinds: [kind],
    history,
    active: [],
    onError: (_, error) => {
      throw error;
    },
  });

export type ShownMemory = {
  key: string;
  kind: string;
  lane: MemoryLane;
  title: string;
  assetIds: string[];
  from: string;
  to: string;
};

type Server = { history: MemoryHistory; active: ActiveMemory[] };

export const newServer = (): Server => ({ history: {}, active: [] });

/** Runs the job each night for the day and the three after it, and returns every card in the order they were made. */
export const runNights = async (
  nights: string[],
  kindsOn: (night: string) => MemoryKind[],
  {
    server = newServer(),
    context = memoryContext(nights[0], []),
    once = false,
    onError = (_, error) => {
      throw error;
    },
  }: {
    server?: Server;
    context?: MemoryContext;
    /** asks for each day only once, which is quicker and the same while no card is lost */
    once?: boolean;
    onError?: (kind: MemoryKind, error: unknown) => void;
  } = {},
) => {
  const shown = new Map<string, ShownMemory>();
  for (const [index, night] of nights.entries()) {
    const isAsked = (daysAway: number, daysAhead: number) =>
      !once || index === 0 || daysAway === Math.min(daysAhead, 3);
    for (const [daysAway, day] of daysFrom(night, 4).entries()) {
      const kinds = kindsOn(night).filter(
        ({ daysAhead = Infinity, todayOnly }) =>
          daysAway <= daysAhead && (todayOnly ? daysAway === 0 : isAsked(daysAway, daysAhead)),
      );
      server.active = server.active.filter(({ to }) => to >= night);
      const selected = await selectMemories({
        ...server,
        context: { ...context, target: memoryDay(day) },
        kinds,
        onError,
      });
      for (const { kind, candidate, picked, rank, replaces, cutsShort } of selected) {
        const id = newUuid();
        const from = candidate.showFrom?.toISODate() ?? day;
        const card = { assetIds: picked.assetIds, kind: kind.name, from, to: addDays(from, candidate.showDays - 1) };
        const { key, title, personId, memoryAt } = candidate;
        server.history[key] = historyEntry(kind, candidate, day, picked.assetIds);
        for (const id of replaces) {
          shown.delete(id);
        }
        for (const id of cutsShort) {
          shown.get(id)!.to = addDays(from, -1);
          server.active.find((other) => other.id === id)!.to = addDays(from, -1);
        }
        server.active = [
          ...server.active.filter(({ id }) => !replaces.includes(id)),
          { ...card, id, isSaved: false, rank, title, personId, year: memoryAt.getUTCFullYear() },
        ];
        shown.set(id, { ...card, key, title, lane: kind.lane });
      }
    }
  }
  return shown.values().toArray();
};

/** how many of the cards are on show on each day */
export const countOnShow = (shown: ShownMemory[], days: string[]) =>
  days.map((day) => shown.filter(({ from, to }) => from <= day && day <= to).length);
