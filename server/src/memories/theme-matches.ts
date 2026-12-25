import { groupBy } from 'lodash-es';
import { createHash } from 'node:crypto';
import { SystemMetadataKey } from 'src/enum.js';
import { daysBetween, weekendOf } from 'src/memories/days.js';
import { cosineSimilarity } from 'src/memories/embeddings.js';
import type { MemoryContext, MemoryLibrary, MemoryPhoto } from 'src/memories/memory-kind.js';
import { perLibrary } from 'src/memories/per-library.js';
import { countMoments } from 'src/memories/photo-picker.js';
import { stillsOf } from 'src/memories/stills.js';
import { themes, type Theme } from 'src/memories/themes.js';

/** the margins were checked only on a theme's closest photos, and let anything through further down */
const MAX_NEAREST = 200;
/** keeps "closest" meaningful in a small library */
const NEAREST_SHARE = 0.01;
/** a smaller library has too few photos to call any of them close */
const MIN_NEAREST = 15;
/** how long matches are kept before looking again */
const KEEP_DAYS = 7;
/** quarter-hours with a match that make a day one of that activity */
const MIN_ACTIVITY_MOMENTS = 2;

export type ThemeMatches = {
  /** by the theme's title, one photo for each distinct moment */
  themes: Record<string, string[]>;
  /** days given over to one activity, with every photo of it from those days */
  activities: { theme: string; assetIds: string[] }[];
};

export type StoredThemeMatches = ThemeMatches & {
  foundOn: string;
  /** the model and list of themes they were found with */
  version: string;
};

const versionOf = (modelName: string) =>
  createHash('sha1')
    .update(JSON.stringify([modelName, themes]))
    .digest('hex');

const parse = (embedding: string) => JSON.parse(embedding) as number[];

/** The days on which a theme was what the user was doing, a weekend counting as one. */
const findActivities = async (
  library: MemoryLibrary,
  matches: MemoryPhoto[],
  [prompt, ...confusers]: number[][],
  { repositories }: MemoryContext,
) => {
  const byDay = groupBy(stillsOf(library.photos), ({ day }) => day);
  const activities: string[][] = [];
  for (const matched of Object.values(groupBy(matches, ({ day }) => weekendOf(day) ?? day))) {
    const ordered = matched.toSorted((a, b) => a.takenAt.getTime() - b.takenAt.getTime());
    if (countMoments(ordered) < MIN_ACTIVITY_MOMENTS) {
      continue;
    }
    // the day is known to be about the activity, so its other photos need only lean towards it
    const photos = [...new Set(matched.map(({ day }) => day))].flatMap((day) => byDay[day]);
    const rows = await repositories.memory.getEmbeddings(photos.map(({ id }) => id));
    const close = rows
      .map(({ assetId, embedding }) => ({ assetId, embedding: parse(embedding) }))
      .filter(({ embedding }) => {
        const similarity = cosineSimilarity(embedding, prompt);
        return confusers.every((confuser) => similarity >= cosineSimilarity(embedding, confuser));
      });
    activities.push([...new Set([...matched.map(({ id }) => id), ...close.map(({ assetId }) => assetId)])]);
  }
  return activities;
};

const search = async (context: MemoryContext, modelName: string, limit: number): Promise<ThemeMatches> => {
  const { library, ownerId, picker, repositories } = context;
  const photosById = new Map(stillsOf(library.photos).map((photo) => [photo.id, photo]));
  const encode = (text: string) => repositories.machineLearning.encodeText(text, { modelName });

  const found: ThemeMatches = { themes: {}, activities: [] };
  for (const { title, prompt, confusers, margin, activity } of themes) {
    const embeddings = await Promise.all([prompt, ...confusers].map((text) => encode(text)));
    const [embedding, ...others] = embeddings;
    const rows = await repositories.memory.getThemeMatches(ownerId, { embedding, confusers: others, margin, limit });
    const matches = rows.flatMap(({ assetId }) => photosById.get(assetId) ?? []);
    const moments = await picker.moments(matches);
    found.themes[title] = moments.map(({ id }) => id);
    if (!activity) {
      continue;
    }
    const vectors = embeddings.map((embedding) => parse(embedding));
    const activities = await findActivities(library, matches, vectors, context);
    found.activities.push(...activities.map((assetIds) => ({ theme: title, assetIds })));
  }
  return found;
};

export type ThemePhotos = { theme: Theme; photos: MemoryPhoto[] };

/** Photos by theme and by day of one activity. Searched for once a week, as it takes a search for every theme. */
export const findThemeMatches = perLibrary(async (library, context: MemoryContext, modelName: string) => {
  const { ownerId, target, repositories } = context;
  const photosById = new Map(library.photos.map((photo) => [photo.id, photo]));
  const limit = Math.min(MAX_NEAREST, Math.floor(stillsOf(library.photos).length * NEAREST_SHARE));
  if (limit < MIN_NEAREST) {
    return { themes: [], activities: [] };
  }

  const today = target.toISODate();
  const version = versionOf(modelName);
  const stored = (await repositories.systemMetadata.get(SystemMetadataKey.MemoriesThemes)) ?? {};
  let matches: StoredThemeMatches | undefined = stored[ownerId];
  if (!matches || matches.version !== version || Math.abs(daysBetween(matches.foundOn, today)) >= KEEP_DAYS) {
    matches = { ...(await search(context, modelName, limit)), foundOn: today, version };
    await repositories.systemMetadata.set(SystemMetadataKey.MemoriesThemes, { ...stored, [ownerId]: matches });
  }

  const photosOf = (assetIds: string[]) =>
    assetIds.flatMap((id) => photosById.get(id) ?? []).toSorted((a, b) => a.takenAt.getTime() - b.takenAt.getTime());
  const themeOf = new Map(themes.map((theme) => [theme.title, theme]));
  const resolve = (title: string, assetIds: string[]): ThemePhotos[] => {
    const photos = photosOf(assetIds);
    return photos.length > 0 ? [{ theme: themeOf.get(title)!, photos }] : [];
  };
  return {
    themes: Object.entries(matches.themes).flatMap(([title, assetIds]) => resolve(title, assetIds)),
    activities: matches.activities.flatMap(({ theme, assetIds }) => resolve(theme, assetIds)),
  };
});
