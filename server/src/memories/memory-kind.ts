import type { DateTime } from 'luxon';
import type { FamiliarPlaces, Point } from 'src/memories/familiar-places.js';
import type { PhotoPicker, PickOptions } from 'src/memories/photo-picker.js';
import type { MachineLearningRepository } from 'src/repositories/machine-learning.repository.js';
import type { MemoryRepository } from 'src/repositories/memory.repository.js';
import type { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';

/** Position in the lane, first to last. Written to the card, so the clients need not know about kinds. */
export enum MemoryLane {
  Recap = 0,
  Birthday = 1,
  EventOrTrip = 2,
  BackHere = 3,
  OnThisDay = 4,
  RandomPick = 5,
}

/** A named, visible person in a photo. */
export type MemoryPerson = {
  id: string;
  name: string;
  /** share of the picture the face fills, 0 to 1 */
  faceArea: number;
};

/** What a picture is like at a glance, each from 0 up; brightness ends at 1. */
export type PhotoLook = { brightness: number; contrast: number; colour: number };

/** One photo or video, standing for its whole stack. */
export type MemoryPhoto = {
  id: string;
  /** every file of the shot, this one included */
  assetIds: string[];
  /** wall-clock time where it was taken, held as UTC */
  takenAt: Date;
  /** `takenAt` as yyyy-mm-dd */
  day: string;
  isVideo: boolean;
  isCamera: boolean;
  isFavorite: boolean;
  /** a photo app wrote one of its files, such as a Lightroom export */
  isEdited: boolean;
  rating: number | null;
  latitude: number | null;
  longitude: number | null;
  city: string | null;
  state: string | null;
  country: string | null;
  duplicateId: string | null;
  people: MemoryPerson[];
  /** shows people, from about when a hidden person was there, who may be one of them without their face being found */
  mayShowHidden: boolean;
  /** from an outing with a hidden person, whoever or whatever it shows */
  isWithHidden: boolean;
  look: PhotoLook | null;
  exposureSeconds: number | null;
};

/** An album the user owns, with those of its photos that are in their library. */
export type MemoryAlbum = {
  id: string;
  name: string;
  /** oldest first */
  photos: MemoryPhoto[];
};

export type MemoryLibrary = {
  /** oldest first */
  photos: MemoryPhoto[];
  albums: MemoryAlbum[];
  familiarPlaces: FamiliarPlaces;
  /** the person who is the user; undefined when that isn't certain */
  accountHolderId?: string;
};

export type MemoryContext = {
  ownerId: string;
  /** the local calendar day the cards would first show on, as midnight UTC */
  target: DateTime<true>;
  library: MemoryLibrary;
  picker: PhotoPicker;
  /** the CLIP model behind the stored embeddings; undefined when smart search is off */
  clipModel?: string;
  repositories: {
    memory: MemoryRepository;
    machineLearning: MachineLearningRepository;
    systemMetadata: SystemMetadataRepository;
  };
};

/** First and last capture day, inclusive, as yyyy-mm-dd. */
export type DayRange = { from: string; to: string };

export type MemoryCandidate = {
  /** what the card is about, the same each time it comes round, e.g. `trip:2019-03-04` */
  key: string;
  title: string;
  subtitle?: string;
  /** the person the title names, so that it can go when they are hidden */
  personId?: string;
  /** everything the card could show; the shared picker chooses from it */
  photos: MemoryPhoto[];
  pick?: PickOptions;
  /** the fewest photos this card may end up with, in place of its kind's `minPhotos` */
  minPhotos?: number;
  /** first day on show; `context.target` unless given */
  showFrom?: DateTime<true>;
  /** days on show, counting the first; for a random pick, the most it may have */
  showDays: number;
  memoryAt: Date;
  /** capture days this card speaks for, so a kind with `yieldsToCover` stays quiet about them */
  covers?: DayRange[];
  /** where the card is about; another of its kind near here counts as a repeat, whatever its key */
  place?: Point;
  /** each from 0 to 1; beauty is worked out from the chosen photos */
  rank: { significance: number; relevance: number; surprise: number };
};

/** The fewest photos on any card. */
export const MIN_PHOTOS = 4;
/** Long enough that a card comes round once a year, whichever day it lands on. */
export const YEARLY_REPEAT_DAYS = 300;
/** The longest a random pick is on show. */
export const RANDOM_PICK_DAYS = 7;
/** Three months from the last day of a random pick to its next start, if it has other photos to show by then. */
export const RANDOM_PICK_REPEAT_DAYS = 91 + RANDOM_PICK_DAYS;
/** Six months: how long it rests when nothing calls for it sooner. */
export const RANDOM_PICK_REST_DAYS = 183 + 7;

export type MemoryKindName =
  | 'activity'
  | 'annual'
  | 'back_here'
  | 'best_of_month'
  | 'day_in'
  | 'event'
  | 'looking_back'
  | 'on_this_day'
  | 'person_year'
  | 'season_recap'
  | 'spotlight'
  | 'theme'
  | 'through_the_years'
  | 'trip'
  | 'year_recap'
  | 'you_two';

/** The kinds with cards about one outing or day, and not a longer time. */
export const KINDS_ABOUT_DAYS: ReadonlySet<string> = new Set<MemoryKindName>([
  'activity',
  'day_in',
  'event',
  'looking_back',
  'on_this_day',
  'trip',
]);

export type MemoryKind = {
  /** stored in the memory's `data.kind` */
  name: MemoryKindName;
  lane: MemoryLane;
  /** the same key is not shown again until this many days after it last appeared */
  repeatAfterDays: number;
  /** how long before a card shows it may be made, by the server's own calendar; as early as the job runs unless given */
  daysAhead?: number;
  /** drop a card whose photos all come from days that a recent card covers */
  yieldsToCover?: boolean;
  /** kinds whose cards about the same days take this kind's title instead of getting a second card */
  renames?: MemoryKindName[];
  /** ask only about the current day, for a card that depends on where the user is now */
  todayOnly?: boolean;
  /** cards that would start showing on `context.target`; for a random pick, every card it could show */
  generate(context: MemoryContext): MemoryCandidate[] | Promise<MemoryCandidate[]>;
  /** the fewest photos the card may end up with, once near-duplicates and most videos are gone; `MIN_PHOTOS` unless given */
  minPhotos?: number;
  /** the rest of the kind's bar, asked only of a card that isn't a repeat; without it, `generate` offers only cards worth showing */
  passes?(candidate: MemoryCandidate, context: MemoryContext): boolean | Promise<boolean>;
};
