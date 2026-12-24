import { uniqBy } from 'lodash-es';
import {
  MemoryLane,
  RANDOM_PICK_REPEAT_DAYS,
  type MemoryCandidate,
  type MemoryContext,
  type MemoryKind,
  type MemoryLibrary,
} from 'src/memories/memory-kind.js';
import { THEME_MODEL, themes } from 'src/memories/themes.js';
import { cleanModelName } from 'src/utils/misc.js';

const MIN_DAYS = 15;
/** The margins were checked only on a theme's closest photos; further down they let anything through. */
const MAX_NEAREST = 200;
/** keeps "closest" meaningful in a library much smaller than the one the margins were checked on */
const NEAREST_SHARE = 0.01;

const daysIn = ({ photos }: Pick<MemoryCandidate, 'photos'>) => uniqBy(photos, ({ day }) => day).length;

const findCards = async (
  { ownerId, library, picker, repositories }: MemoryContext,
  modelName: string,
): Promise<MemoryCandidate[]> => {
  const photosById = new Map(library.photos.filter(({ isVideo }) => !isVideo).map((photo) => [photo.id, photo]));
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
};

/** One search serves every day of a run, as they all share a library. */
const cardsByLibrary = new WeakMap<MemoryLibrary, Promise<MemoryCandidate[]>>();

export const theme: MemoryKind = {
  name: 'theme',
  lane: MemoryLane.RandomPick,
  repeatAfterDays: RANDOM_PICK_REPEAT_DAYS,

  generate(context) {
    if (!context.clipModel || cleanModelName(context.clipModel) !== THEME_MODEL) {
      return [];
    }
    let cards = cardsByLibrary.get(context.library);
    if (!cards) {
      cards = findCards(context, context.clipModel);
      cardsByLibrary.set(context.library, cards);
    }
    return cards;
  },

  passes: (candidate) => daysIn(candidate) >= MIN_DAYS,
};
