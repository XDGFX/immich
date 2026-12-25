import { dayInCards } from 'src/memories/kinds/day-in.js';
import { eventCards } from 'src/memories/kinds/event.js';
import { tripCards } from 'src/memories/kinds/trip.js';
import {
  MemoryLane,
  RANDOM_PICK_DAYS,
  RANDOM_PICK_REPEAT_DAYS,
  type MemoryCandidate,
  type MemoryKind,
} from 'src/memories/memory-kind.js';
import { mainPlace } from 'src/memories/titles.js';

const MIN_PHOTOS = 8;

const atAnyTime = () => true;

const tripTitle = ({ title, photos }: MemoryCandidate) => {
  const place = mainPlace(photos);
  return place ? `Trip to ${place}` : title;
};

/** Trips, events and days out, away from their anniversaries. */
export const lookingBack: MemoryKind = {
  name: 'looking_back',
  lane: MemoryLane.RandomPick,
  repeatAfterDays: RANDOM_PICK_REPEAT_DAYS,
  minPhotos: MIN_PHOTOS,

  generate(context) {
    const trips = tripCards(context, atAnyTime).map((card) => ({ ...card, title: tripTitle(card) }));
    return [...trips, ...eventCards(context, atAnyTime), ...dayInCards(context, atAnyTime)].map((card) => ({
      ...card,
      key: `looking_back:${card.key}`,
      showDays: RANDOM_PICK_DAYS,
    }));
  },
};
