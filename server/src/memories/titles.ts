import { countBy, groupBy, sortBy, uniq } from 'lodash-es';
import { DateTime } from 'luxon';
import type { MemoryLibrary, MemoryPerson, MemoryPhoto } from 'src/memories/memory-kind.js';

const MAIN_SHARE = 0.6;
const MAX_COUNTRIES = 3;
const NUMBERS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
];
const WITH_ARTICLE = /^(United |Netherlands$|Philippines$|Bahamas$|Maldives$|Gambia$|Czech Republic$)/;

/** People type names with stray spaces, and a title shows them. */
export const tidyName = (name: string) => name.replaceAll(/\s+/g, ' ').trim();

export type PlaceLevel = 'city' | 'state' | 'country';

const parse = (day: string) => DateTime.fromISO(day, { zone: 'utc', locale: 'en-GB' });

export const formatDay = (day: string) => parse(day).toFormat('d MMMM yyyy');

export const formatMonths = (from: string, to: string) => {
  const [start, end] = [parse(from), parse(to)];
  if (start.hasSame(end, 'month')) {
    return start.toFormat('MMMM yyyy');
  }
  return `${start.toFormat(start.hasSame(end, 'year') ? 'MMMM' : 'MMMM yyyy')} to ${end.toFormat('MMMM yyyy')}`;
};

export const formatDuration = (from: string, to: string) => {
  const [start, end] = [parse(from), parse(to)];
  const days = Math.round(end.diff(start, 'days').days) + 1;
  if (days === 2 && start.weekday === 6) {
    return 'A weekend';
  }
  const number = NUMBERS[days] ?? String(days);
  return `${number.charAt(0).toUpperCase()}${number.slice(1)} ${days === 1 ? 'day' : 'days'}`;
};

const withArticle = (country: string) => {
  const name = country === 'United States of America' ? 'United States' : country;
  return WITH_ARTICLE.test(name) ? `the ${name}` : name;
};

export const joinNames = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

export const formatYears = (years: number[]) => {
  const inOrder = uniq(years).sort((a, b) => a - b);
  return inOrder.length > 3 ? `${inOrder[0]} to ${inOrder.at(-1)}` : joinNames(inOrder.map(String));
};

/** The place that took up most of the photos; each day counts the same, however many photos it has. */
export const placeAt = (photos: MemoryPhoto[], level: PlaceLevel) => {
  const shares = placeShares(photos, level);
  return shares[0]?.share >= MAIN_SHARE ? shares[0].name : undefined;
};

const placeShares = (photos: MemoryPhoto[], level: PlaceLevel) => {
  const days = Object.values(
    groupBy(
      photos.filter(({ country }) => country),
      ({ day }) => day,
    ),
  );
  const shares: Record<string, number> = {};
  for (const day of days) {
    for (const photo of day) {
      const name = photo[level] ?? '';
      shares[name] = (shares[name] ?? 0) + 1 / day.length / days.length;
    }
  }
  delete shares[''];
  return sortBy(
    Object.entries(shares).map(([name, share]) => ({ name, share })),
    ({ share }) => -share,
  );
};

/** The narrowest name that fits most of the photos: a city, then a state, then a country or a few of them. */
export const mainPlace = (photos: MemoryPhoto[]) => {
  const narrow = placeAt(photos, 'city') ?? placeAt(photos, 'state');
  if (narrow) {
    return narrow;
  }

  const country = placeAt(photos, 'country');
  if (country) {
    return withArticle(country);
  }

  const main = new Set(
    placeShares(photos, 'country')
      .slice(0, MAX_COUNTRIES)
      .map(({ name }) => name),
  );
  const inOrder = uniq(photos.map(({ country }) => country)).filter((name): name is string => !!name && main.has(name));
  return inOrder.length > 0 ? joinNames(inOrder.map((name) => withArticle(name))) : undefined;
};

/** The named person in the most photos, other than the user. */
export const mainPerson = (
  photos: MemoryPhoto[],
  { accountHolderId }: Pick<MemoryLibrary, 'accountHolderId'>,
): (MemoryPerson & { share: number }) | undefined => {
  const people = photos.flatMap(({ people }) => people).filter(({ id }) => id !== accountHolderId);
  const counts = countBy(people, ({ id }) => id);
  const [person] = sortBy(people, ({ id }) => -counts[id]);
  return person && { ...person, share: counts[person.id] / photos.length };
};
