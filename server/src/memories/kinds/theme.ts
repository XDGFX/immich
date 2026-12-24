import { isMemoryModel } from 'src/memories/clip-model.js';
import { dateOf, daysOf, toRanges } from 'src/memories/days.js';
import {
  MemoryLane,
  RANDOM_PICK_DAYS,
  RANDOM_PICK_REPEAT_DAYS,
  type MemoryContext,
  type MemoryKind,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { findThemeMatches } from 'src/memories/theme-matches.js';
import type { Activity } from 'src/memories/themes.js';
import { formatDay } from 'src/memories/titles.js';

const MIN_DAYS = 15;
const MIN_ACTIVITY_PHOTOS = 6;

const dayOf = ({ day }: MemoryPhoto) => day;

const matchesIn = (context: MemoryContext) =>
  context.clipModel && isMemoryModel(context.clipModel)
    ? findThemeMatches(context.library, context, context.clipModel)
    : { themes: [], activities: [] };

export const theme: MemoryKind = {
  name: 'theme',
  lane: MemoryLane.RandomPick,
  repeatAfterDays: RANDOM_PICK_REPEAT_DAYS,
  minPhotos: MIN_DAYS,

  async generate(context) {
    const { themes } = await matchesIn(context);
    return themes.map(({ theme: { title }, photos }) => ({
      key: `theme:${title}`,
      title,
      photos,
      pick: { groupBy: dayOf, isMatched: true },
      showDays: RANDOM_PICK_DAYS,
      memoryAt: photos.at(-1)!.takenAt,
      rank: { significance: 0.4, relevance: 0.5, surprise: 0.5 },
    }));
  },

  passes: ({ photos }) => daysOf(photos).length >= MIN_DAYS,
};

const titleOf = ({ name, weekend }: Activity, days: string[]) => (days.length > 1 ? weekend : `A day of ${name}`);

/** One day or weekend of an activity, such as DIY. */
export const activity: MemoryKind = {
  name: 'activity',
  lane: MemoryLane.RandomPick,
  repeatAfterDays: RANDOM_PICK_REPEAT_DAYS,
  minPhotos: MIN_ACTIVITY_PHOTOS,

  async generate(context) {
    const { activities } = await matchesIn(context);
    return activities.map(({ theme, photos }) => {
      const days = daysOf(photos);
      return {
        key: `activity:${theme.title}:${days[0]}`,
        title: titleOf(theme.activity!, days),
        subtitle: formatDay(days[0]),
        photos,
        pick: { isMatched: true, about: [theme.prompt] },
        showDays: RANDOM_PICK_DAYS,
        memoryAt: dateOf(days[0]),
        covers: toRanges(days),
        rank: { significance: 0.4, relevance: 0.5, surprise: 0.5 },
      };
    });
  },
};
