import { findAlbumEvents } from 'src/memories/album-events.js';
import { anniversaryRank, isAnniversary } from 'src/memories/anniversary.js';
import { dateOf, occasionDay, toRanges, yearOf } from 'src/memories/days.js';
import { hasAnnualCard } from 'src/memories/kinds/annual.js';
import {
  MemoryLane,
  YEARLY_REPEAT_DAYS,
  type MemoryCandidate,
  type MemoryContext,
  type MemoryKind,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { formatDay, formatYears } from 'src/memories/titles.js';

const SHOW_DAYS = 3;

/** A card for each event whose latest edition `isDue`, going by its first day. */
export const eventCards = ({ library, target }: MemoryContext, isDue: (day: string) => boolean): MemoryCandidate[] =>
  findAlbumEvents(library).series.flatMap((series) => {
    const editions = series.filter(({ from }) => yearOf(from) < target.year);
    const latest = editions.at(-1);
    if (!latest || !isDue(latest.from) || hasAnnualCard(library, latest.key, target.year)) {
      return [];
    }

    const isRepeated = editions.length > 1;
    const isSameName = editions.every(({ title }) => title === latest.title);
    const editionOf = new Map(editions.flatMap(({ from, photos }) => photos.map(({ id }) => [id, from] as const)));
    return {
      key: `event:${latest.key}`,
      title: isSameName ? latest.title : latest.seriesTitle,
      subtitle: isRepeated ? formatYears(editions.map(({ from }) => yearOf(from))) : formatDay(latest.from),
      photos: editions.flatMap(({ photos }) => photos),
      pick: { groupBy: (photo: MemoryPhoto) => (isRepeated ? editionOf.get(photo.id)! : occasionDay(photo)) },
      showDays: SHOW_DAYS,
      memoryAt: dateOf(latest.from),
      covers: toRanges(editions.flatMap(({ days }) => days)),
      rank: anniversaryRank(latest.from, target, isRepeated ? 1 : 0.9),
    };
  });

export const event: MemoryKind = {
  name: 'event',
  lane: MemoryLane.EventOrTrip,
  repeatAfterDays: YEARLY_REPEAT_DAYS,
  renames: ['event', 'day_in', 'trip', 'on_this_day'],

  generate: (context) => eventCards(context, (day) => isAnniversary(day, context.target)),
};
