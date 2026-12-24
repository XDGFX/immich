import { findAlbumEvents } from 'src/memories/album-events.js';
import { anniversaryRank, isAnniversary, yearOf } from 'src/memories/anniversary.js';
import { occasionDay, toRanges } from 'src/memories/days.js';
import { hasAnnualCard } from 'src/memories/kinds/annual.js';
import { MemoryLane, type MemoryKind, type MemoryPhoto } from 'src/memories/memory-kind.js';
import { formatDay, formatYears } from 'src/memories/titles.js';

const SHOW_DAYS = 3;

export const event: MemoryKind = {
  name: 'event',
  lane: MemoryLane.EventOrTrip,
  repeatAfterDays: 300,
  renames: ['event', 'day_in', 'trip', 'on_this_day'],

  generate({ library, target }) {
    return findAlbumEvents(library).series.flatMap((series) => {
      const editions = series.filter(({ from }) => yearOf(from) < target.year);
      const latest = editions.at(-1);
      if (!latest || !isAnniversary(latest.from, target) || hasAnnualCard(library, latest.key, target.year)) {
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
        memoryAt: new Date(`${latest.from}T00:00:00.000Z`),
        covers: toRanges(editions.flatMap(({ days }) => days)),
        rank: anniversaryRank(latest.from, target, isRepeated ? 1 : 0.9),
      };
    });
  },

  passes: () => true,
};
