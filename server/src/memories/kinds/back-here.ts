import { groupBy, uniq, uniqBy } from 'lodash-es';
import { DateTime } from 'luxon';
import { yearOf } from 'src/memories/anniversary.js';
import { daysBetween } from 'src/memories/days.js';
import { AWAY_KM, distanceKm, locationOf, type FamiliarPlaces, type Point } from 'src/memories/familiar-places.js';
import { MemoryLane, type MemoryKind, type MemoryLibrary, type MemoryPhoto } from 'src/memories/memory-kind.js';
import type { PhotoPicker } from 'src/memories/photo-picker.js';
import { formatDay, formatMonths, mainPlace } from 'src/memories/titles.js';

/** a photo older than this says nothing about where the user is now */
const RECENT_DAYS = 3;
/** a stay that began before this is no longer a return, and may be a new home */
const ARRIVED_DAYS = 7;
/** how close an earlier photo was taken for it to show the same place */
const HERE_KM = 25;
/** a longer silence between photos ends a visit */
const MAX_GAP_DAYS = 4;
/** the same for somewhere familiar, where people take photos less often */
const MAX_FAMILIAR_GAP_DAYS = 28;
/** a longer run of photos somewhere familiar is living there, and only this much of its end is shown */
const LAST_DAYS = 28;
const MIN_MOMENTS = 4;
/** three days, and the day before for zones behind UTC */
const SHOW_DAYS = 4;
/** recent photos this close together, in degrees, are looked up once */
const LOOKUP_GRID = 0.05;

/** Whether a photo's capture day, where it was taken, says where the user is on `today`, a UTC day. */
export const isRecentCapture = (day: string, today: string) => {
  const age = daysBetween(day, today);
  return age >= -1 && age <= RECENT_DAYS;
};

const within = (photos: MemoryPhoto[], here: Point, km: number) =>
  photos.filter((photo) => {
    const point = locationOf(photo);
    return point && distanceKm(point, here) <= km;
  });

const visitsOf = (photos: MemoryPhoto[], familiarPlaces: FamiliarPlaces) => {
  const visits: MemoryPhoto[][] = [];
  for (const photo of photos) {
    const last = visits.at(-1)?.at(-1);
    const maxGap = last && familiarPlaces.isAway(last) ? MAX_GAP_DAYS : MAX_FAMILIAR_GAP_DAYS;
    if (last && daysBetween(last.day, photo.day) <= maxGap) {
      visits.at(-1)!.push(photo);
    } else {
      visits.push([photo]);
    }
  }
  return visits;
};

const isWorthShowing = async (visit: MemoryPhoto[], picker: PhotoPicker) => {
  if (visit.some(({ isFavorite }) => isFavorite)) {
    return true;
  }
  const moments = await picker.moments(visit);
  return moments.length >= MIN_MOMENTS;
};

/** Adds camera photos without a location, from the days when every other photo was taken here. */
const withUnlocated = (visit: MemoryPhoto[], photos: MemoryPhoto[]) => {
  const here = new Set(visit);
  const days = new Set(visit.map(({ day }) => day));
  const sameDays = Object.values(
    groupBy(
      photos.filter(({ day }) => days.has(day)),
      ({ day }) => day,
    ),
  );
  return sameDays.flatMap((day) => {
    const isOnlyHere = day.every((photo) => here.has(photo) || !locationOf(photo));
    return day.filter((photo) => here.has(photo) || (isOnlyHere && !locationOf(photo) && photo.isCamera));
  });
};

/** The latest earlier visit worth showing, or the end of living here, when the user is back after a year or more. */
const findEarlierVisit = async (
  { photos, familiarPlaces }: MemoryLibrary,
  here: Point,
  today: string,
  picker: PhotoPicker,
) => {
  const nearby = within(photos, here, AWAY_KM).filter(({ day }) => daysBetween(day, today) >= -1);
  const arrival = nearby.find(({ day }) => daysBetween(day, today) <= ARRIVED_DAYS)!;
  const before = nearby.filter(({ day }) => day < arrival.day);
  const yearBefore = DateTime.fromISO(arrival.day, { zone: 'utc' }).minus({ years: 1 }).toISODate()!;
  if (before.length === 0 || before.at(-1)!.day > yearBefore) {
    return;
  }

  for (const visit of visitsOf(within(before, here, HERE_KM), familiarPlaces).toReversed()) {
    const last = visit.at(-1)!;
    const lastDays = visit.filter(({ day }) => daysBetween(day, last.day) < LAST_DAYS);
    const livedHere = lastDays.length < visit.length && !familiarPlaces.isAway(last);
    const shown = withUnlocated(livedHere ? lastDays : visit, photos);
    if (await isWorthShowing(shown, picker)) {
      return { photos: shown, livedHere };
    }
    if (livedHere) {
      return;
    }
  }
};

export const backHere: MemoryKind = {
  name: 'back_here',
  lane: MemoryLane.BackHere,
  repeatAfterDays: 300,
  todayOnly: true,

  async generate({ library, target, picker }) {
    const { photos, familiarPlaces } = library;
    const today = target.toISODate();
    const returns = photos.flatMap((photo) => {
      const point = isRecentCapture(photo.day, today) && familiarPlaces.isAway(photo) ? locationOf(photo) : undefined;
      return point ? [point] : [];
    });
    const spots = uniqBy(
      returns.toReversed(),
      ({ latitude, longitude }) => `${Math.floor(latitude / LOOKUP_GRID)}:${Math.floor(longitude / LOOKUP_GRID)}`,
    );

    const cards = [];
    for (const here of spots) {
      const earlier = await findEarlierVisit(library, here, today, picker);
      if (!earlier) {
        continue;
      }
      const { photos: visit, livedHere } = earlier;
      const [from, to] = [visit[0].day, visit.at(-1)!.day];
      const when = from === to ? formatDay(from) : formatMonths(from, to);
      const place = mainPlace(visit);
      const days = uniq(visit.map(({ day }) => day)).length;
      cards.push({
        key: `back_here:${from}`,
        title: place ? `Back in ${place}` : 'Back here',
        subtitle: livedHere ? `Before you left, ${when}` : when,
        photos: visit,
        place: here,
        pick: days > 1 ? { groupBy: ({ day }: MemoryPhoto) => day } : undefined,
        showFrom: target.minus({ days: 1 }),
        showDays: SHOW_DAYS,
        memoryAt: new Date(`${from}T00:00:00.000Z`),
        covers: [{ from, to }],
        rank: {
          significance: Math.min(1, 0.5 + days / 14),
          relevance: 1,
          surprise: Math.min(1, (target.year - yearOf(to)) / 10),
        },
      });
    }
    return uniqBy(cards, ({ key }) => key);
  },

  // The bar decides which earlier visit to show, so `generate` applies it.
  passes: () => true,
};
