import { daysOf } from 'src/memories/days.js';
import {
  MemoryLane,
  RANDOM_PICK_REPEAT_DAYS,
  type MemoryCandidate,
  type MemoryContext,
  type MemoryKind,
} from 'src/memories/memory-kind.js';
import { perLibrary } from 'src/memories/per-library.js';
import { stillsOf } from 'src/memories/stills.js';
import { THEME_MODEL, themes } from 'src/memories/themes.js';
import { cleanModelName } from 'src/utils/misc.js';

const MIN_DAYS = 15;
/** the margins were checked only on a theme's closest photos, and let anything through further down */
const MAX_NEAREST = 200;
/** keeps "closest" meaningful in a small library */
const NEAREST_SHARE = 0.01;

const findCards = perLibrary(async (library, { ownerId, picker, repositories }: MemoryContext, modelName: string) => {
  const photosById = new Map(stillsOf(library.photos).map((photo) => [photo.id, photo]));
  const limit = Math.min(MAX_NEAREST, Math.floor(photosById.size * NEAREST_SHARE));
  if (limit < MIN_DAYS) {
    return [];
  }

  const encode = (text: string) => repositories.machineLearning.encodeText(text, { modelName });

  const cards: MemoryCandidate[] = [];
  for (const { title, prompt, confusers, margin } of themes) {
    const [embedding, ...others] = await Promise.all([prompt, ...confusers].map((text) => encode(text)));
    const matches = await repositories.memory.getThemeMatches(ownerId, { embedding, confusers: others, margin, limit });
    const photos = await picker.moments(matches.flatMap(({ assetId }) => photosById.get(assetId) ?? []));
    if (photos.length === 0) {
      continue;
    }
    cards.push({
      key: `theme:${title}`,
      title,
      photos,
      pick: { groupBy: ({ day }) => day },
      showDays: 3,
      memoryAt: photos.at(-1)!.takenAt,
      rank: { significance: 0.4, relevance: 0.5, surprise: 0.5 },
    });
  }
  return cards;
});

export const theme: MemoryKind = {
  name: 'theme',
  lane: MemoryLane.RandomPick,
  repeatAfterDays: RANDOM_PICK_REPEAT_DAYS,
  minPhotos: MIN_DAYS,

  generate(context) {
    if (!context.clipModel || cleanModelName(context.clipModel) !== THEME_MODEL) {
      return [];
    }
    return findCards(context.library, context, context.clipModel);
  },

  passes: ({ photos }) => daysOf(photos).length >= MIN_DAYS,
};
