import { max, meanBy, min, range } from 'lodash-es';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';

export const AWAY_KM = 100;
const CELLS_PER_DEGREE = 4;
/** A place is judged on a year of photos, so that a yearly holiday never adds up to a familiar place. */
const MONTHS_BEFORE = 6;
const MONTHS_AFTER = 5;
const MIN_WEEKS = 6;
/** a stay of up to two months never touches this many */
const MIN_MONTHS = 4;
/** a place stays familiar through a gap of up to this long */
const MAX_GAP_MONTHS = 12;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const EARTH_RADIUS_KM = 6371;

export type Point = { latitude: number; longitude: number };

export type FamiliarPlaces = {
  /** more than 100 km from everywhere familiar at the time; false without a location or a familiar place */
  isAway(photo: Pick<MemoryPhoto, 'day' | 'latitude' | 'longitude'>): boolean;
  /** within 100 km of a place that was familiar at any time */
  isNearAny(point: Point): boolean;
};

export const distanceKm = (a: Point, b: Point) => {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(radians(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(radians(a.latitude)) *
      Math.cos(radians(b.latitude)) *
      Math.sin(radians(b.longitude - a.longitude) / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
};

export const locationOf = ({ latitude, longitude }: Pick<MemoryPhoto, 'latitude' | 'longitude'>): Point | undefined =>
  latitude === null || longitude === null ? undefined : { latitude, longitude };

type Visit = { week: number; month: number; point: Point };
type Cell = { x: number; y: number; visits: Visit[] };

const monthOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

/** One visit for each week, month and quarter-degree cell, so that a busy day counts no more than a quiet one. */
const cellsOf = (photos: MemoryPhoto[]) => {
  const cells = new Map<string, Cell>();
  const seen = new Set<string>();
  for (const photo of photos) {
    const point = locationOf(photo);
    if (!point) {
      continue;
    }
    const x = Math.floor(point.longitude * CELLS_PER_DEGREE);
    const y = Math.floor(point.latitude * CELLS_PER_DEGREE);
    const week = Math.floor(photo.takenAt.getTime() / WEEK_MS);
    const month = monthOf(photo.day);
    const visit = `${x}:${y}:${week}:${month}`;
    if (seen.has(visit)) {
      continue;
    }
    seen.add(visit);
    const cell = cells.get(`${x}:${y}`) ?? { x, y, visits: [] };
    cell.visits.push({ week, month, point });
    cells.set(`${x}:${y}`, cell);
  }
  return cells;
};

const isRegular = (visits: Visit[]) =>
  new Set(visits.map(({ week }) => week)).size >= MIN_WEEKS &&
  new Set(visits.map(({ month }) => month)).size >= MIN_MONTHS;

/** The months in which a place was familiar, going by the year around each. */
const familiarMonths = (visits: Visit[]) => {
  const months = visits.map(({ month }) => month);
  const familiar: number[] = [];
  for (const month of range(min(months)! - MONTHS_AFTER, max(months)! + MONTHS_BEFORE + 1)) {
    const year = visits.filter((visit) => visit.month >= month - MONTHS_BEFORE && visit.month <= month + MONTHS_AFTER);
    if (!isRegular(year)) {
      continue;
    }
    const previous = familiar.at(-1);
    if (previous !== undefined && month - previous <= MAX_GAP_MONTHS) {
      familiar.push(...range(previous + 1, month));
    }
    familiar.push(month);
  }
  return familiar;
};

/** Works out, for each month, every place the user was regularly at. */
export const findFamiliarPlaces = (photos: MemoryPhoto[]): FamiliarPlaces => {
  const cells = cellsOf(photos);
  const everywhere: Point[] = [];
  const placesPerMonth = new Map<number, Point[]>();
  for (const { x, y } of cells.values()) {
    const visits = [-1, 0, 1].flatMap((dx) =>
      [-1, 0, 1].flatMap((dy) => cells.get(`${x + dx}:${y + dy}`)?.visits ?? []),
    );
    if (!isRegular(visits)) {
      continue;
    }
    const months = familiarMonths(visits);
    if (months.length === 0) {
      continue;
    }
    const place = {
      latitude: meanBy(visits, ({ point }) => point.latitude),
      longitude: meanBy(visits, ({ point }) => point.longitude),
    };
    everywhere.push(place);
    for (const month of months) {
      placesPerMonth.set(month, [...(placesPerMonth.get(month) ?? []), place]);
    }
  }

  const known = placesPerMonth.keys().toArray();
  const placesIn = (month: number) => {
    let places = placesPerMonth.get(month);
    if (!places) {
      const before = max(known.filter((candidate) => candidate < month));
      const after = min(known.filter((candidate) => candidate > month));
      places = [before, after].flatMap((nearest) => (nearest === undefined ? [] : placesPerMonth.get(nearest)!));
      placesPerMonth.set(month, places);
    }
    return places;
  };

  return {
    isAway(photo) {
      const point = locationOf(photo);
      const places = point ? placesIn(monthOf(photo.day)) : [];
      return !!point && places.length > 0 && places.every((place) => distanceKm(place, point) > AWAY_KM);
    },
    isNearAny: (point) => everywhere.some((place) => distanceKm(place, point) <= AWAY_KM),
  };
};
