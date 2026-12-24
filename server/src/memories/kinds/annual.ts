import { uniq } from 'lodash-es';
import { claimedDays, dateOf, occasionDay, toRanges, yearOf } from 'src/memories/days.js';
import {
  MemoryLane,
  YEARLY_REPEAT_DAYS,
  type MemoryKind,
  type MemoryLibrary,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { countShowable } from 'src/memories/photo-picker.js';
import { stillsOf } from 'src/memories/stills.js';
import { formatYears } from 'src/memories/titles.js';

const SHOW_DAYS = 3;
const MIN_YEARS = 3;
const MIN_PHOTOS = 6;

type Annual = {
  key: string;
  title: string;
  /** album names, as `AlbumName.key`, that mean this day and nothing more */
  names: string[];
  /** month and day the card starts */
  shows: string;
  days: string[];
  /** on its first day, only photos taken from this hour on */
  fromHour: number;
  /** what photos of the day look like */
  about: string[];
};

const ANNUALS: Annual[] = [
  {
    key: 'christmas',
    title: 'Christmas',
    names: ['christmas', 'christmas day', 'christmas eve', 'xmas'],
    shows: '12-24',
    days: ['12-24', '12-25'],
    fromHour: 0,
    about: [
      'christmas',
      'a christmas tree',
      'unwrapping christmas presents',
      'christmas decorations',
      'a christmas dinner',
      'people in santa hats',
    ],
  },
  {
    key: 'new_years_eve',
    title: "New Year's Eve",
    names: ['new years eve', 'new year', 'new years', 'nye'],
    shows: '12-30',
    days: ['12-31'],
    fromHour: 17,
    about: ['a party', 'fireworks', 'friends celebrating at night'],
  },
];

/** A night belongs to the day before it, so 00:10 on 1 January is part of the old year's last evening. */
const isPart = ({ days, fromHour }: Annual, photo: MemoryPhoto) =>
  days.includes(occasionDay(photo).slice(5)) &&
  (occasionDay(photo) !== photo.day || photo.takenAt.getUTCHours() >= fromHour);

const occasionYear = (photo: MemoryPhoto) => yearOf(occasionDay(photo));

const photosBefore = ({ photos }: MemoryLibrary, annual: Annual, year: number) =>
  photos.filter((photo) => isPart(annual, photo) && occasionYear(photo) < year);

const isEnough = (photos: MemoryPhoto[]) =>
  countShowable(photos) >= MIN_PHOTOS && uniq(stillsOf(photos).map((photo) => occasionYear(photo))).length >= MIN_YEARS;

/** Whether an album name means a day that has a card of its own in `year`. */
export const hasAnnualCard = (library: MemoryLibrary, name: string, year: number) =>
  ANNUALS.some((annual) => annual.names.includes(name) && isEnough(photosBefore(library, annual, year)));

export const annual: MemoryKind = {
  name: 'annual',
  lane: MemoryLane.EventOrTrip,
  repeatAfterDays: YEARLY_REPEAT_DAYS,
  minPhotos: MIN_PHOTOS,

  generate({ library, target }) {
    return ANNUALS.filter(({ shows }) => shows === target.toFormat('MM-dd')).flatMap((annual) => {
      const photos = photosBefore(library, annual, target.year);
      if (photos.length === 0) {
        return [];
      }
      return {
        key: `annual:${annual.key}`,
        title: `${annual.title} through the years`,
        subtitle: formatYears(photos.map((photo) => occasionYear(photo))),
        photos,
        pick: { groupBy: (photo: MemoryPhoto) => String(occasionYear(photo)), about: annual.about },
        showDays: SHOW_DAYS,
        memoryAt: dateOf(occasionDay(photos.at(-1)!)),
        covers: toRanges(claimedDays(library, photos)),
        rank: { significance: 0.9, relevance: 1, surprise: 0.5 },
      };
    });
  },

  passes: ({ photos }) => isEnough(photos),
};
