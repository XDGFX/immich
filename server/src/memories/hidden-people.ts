import { groupBy, sortedIndex, uniq } from 'lodash-es';
import { AssetType } from 'src/enum.js';
import { addDays, daysBetween, occasionDay } from 'src/memories/days.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';

/** photos of a hidden person from which the middle of their faces is good enough to compare others with */
export const MIN_HIDDEN_PHOTOS = 10;
/** cosine distance from that middle at which an unnamed face is taken to be theirs */
export const MAX_HIDDEN_FACE_DISTANCE = 0.65;
/** seen on this many days, a hidden person was a part of the user's life */
export const MIN_REGULAR_DAYS = 5;
/** how long before and after that a photo of people may well be from an outing with them */
export const NEARBY_DAYS = 14;
/** a photo this close in time to one of a hidden person is from an outing with them */
const COMPANY_MS = 12 * 60 * 60 * 1000;
/** share of an outing's photos from which it was one with them; low, as many photos of them go unrecognised */
export const MIN_COMPANY_SHARE = 0.5;
/** seen on this many days of an outing, a hidden person was travelling along and not only met */
export const MIN_COMPANION_DAYS = 3;
/** share of an outing's days, from the first to the last on which they were seen, from which it was one with them */
export const MIN_COMPANION_SHARE = 0.5;

/** A photo with the face of a hidden person. */
export type Sighting = {
  assetId: string;
  personGroupId: string;
  localDateTime: Date;
  type: AssetType;
  /** the camera's */
  make: string | null;
};

type Taken = { takenAt: Date };

/** A photo from just after midnight belongs to two days: the date on it, and the evening before. */
const daysOfPhoto = (photo: Taken) => [photo.takenAt.toISOString().slice(0, 10), occasionDay(photo)];

const occasionsOf = (sightings: Sighting[]) =>
  uniq(sightings.map(({ localDateTime }) => occasionDay({ takenAt: localDateTime })));

const byPerson = (sightings: Sighting[]) => Object.values(groupBy(sightings, ({ personGroupId }) => personGroupId));

/** More than strangers in the background. */
const knownPeople = (sightings: Sighting[]) => byPerson(sightings).filter((seen) => seen.length >= MIN_HIDDEN_PHOTOS);

/**
The sightings that tell when someone was there. A message, screenshot or saved picture has no camera, and its date may only
be when it was imported. A video keeps its date, but phones seldom write the camera into it.
*/
const datedByCamera = (sightings: Sighting[]) => sightings.filter(({ make, type }) => make || type === AssetType.Video);

/** Tells whether a photo is from about when a hidden person was there: the same day, or weeks around it for a regular. */
export const newNearbyCheck = (sightings: Sighting[]) => {
  const near = new Set<string>();
  for (const seen of byPerson(datedByCamera(sightings))) {
    const reach = occasionsOf(seen).length >= MIN_REGULAR_DAYS ? NEARBY_DAYS : 0;
    for (const day of uniq(seen.flatMap(({ localDateTime }) => daysOfPhoto({ takenAt: localDateTime })))) {
      for (let away = -reach; away <= reach; away++) {
        near.add(addDays(day, away));
      }
    }
  }
  return (photo: Taken) => daysOfPhoto(photo).some((day) => near.has(day));
};

/** Tells whether a photo is from within hours of a hidden person who is more than a stranger in the background. */
export const newCompanyCheck = (sightings: Sighting[]) => {
  const times = knownPeople(sightings)
    .flatMap((seen) => datedByCamera(seen).map(({ localDateTime }) => localDateTime.getTime()))
    .sort((a, b) => a - b);
  return ({ takenAt }: Taken) =>
    times[sortedIndex(times, takenAt.getTime() - COMPANY_MS)] <= takenAt.getTime() + COMPANY_MS;
};

/** Tells whether a hidden person came along on an outing, however few of its photos are from within hours of them. */
export const newCompanionCheck = (sightings: Sighting[]) => {
  const people = knownPeople(sightings).map((seen) => occasionsOf(datedByCamera(seen)).sort());
  return (photos: Taken[]) => {
    const days = photos.map((photo) => occasionDay(photo)).sort();
    const [first, last] = [days[0], days.at(-1)!];
    return people.some((occasions) => {
      const seen = occasions.filter((day) => day >= first && day <= last);
      return (
        seen.length >= MIN_COMPANION_DAYS &&
        daysBetween(seen[0], seen.at(-1)!) + 1 >= (daysBetween(first, last) + 1) * MIN_COMPANION_SHARE
      );
    });
  };
};

/** Whether a hidden person was a real part of what the photos are about, and not only there for a day of many. */
export const isOutingWithHidden = (photos: MemoryPhoto[]) =>
  photos.filter(({ isWithHidden }) => isWithHidden).length >= photos.length * MIN_COMPANY_SHARE;

/** What a card about an outing may show; undefined when there should be no card. */
export const withoutCompany = (photos: MemoryPhoto[]) =>
  isOutingWithHidden(photos)
    ? undefined
    : photos.filter(({ isWithHidden, mayShowHidden }) => !isWithHidden || !mayShowHidden);
