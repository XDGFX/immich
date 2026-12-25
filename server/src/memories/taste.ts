import { groupBy, range, sumBy } from 'lodash-es';
import { Kind, type Appeal, type Score, type SharedAppeal } from 'src/memories/appeal.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import { stillsOf } from 'src/memories/stills.js';

/** with fewer liked photos there is too little to learn from */
export const MIN_LIKED = 50;
const MAX_LIKED = 2000;
/** a photo taken this close to a liked one is most likely another try at it, not one the user passed over */
const SAME_SHOT_MS = 60 * 1000;
const MIN_PASSED_OVER = 3;
const COMPARISONS = 2;
/** a day counts for no more than this many liked photos */
const FULL_DAY = 20;
const STEPS = 50;
const STEP_SIZE = 10;
/** photos that show how the user's library scores as a whole */
const SAMPLE_SIZE = 1000;
const MIN_SAMPLE = 20;
/** how far taste counts beside the shared score; at 1 it began to favour dim, empty pictures, as raw files often are */
const TASTE_WEIGHT = 0.5;

type Embeddings = Map<string, number[]>;
type Pair = { liked: MemoryPhoto; other: MemoryPhoto; weight: number };

const isLiked = ({ isFavorite, isEdited }: MemoryPhoto) => isFavorite || isEdited;

const evenly = <T>(items: T[], count: number) =>
  range(Math.min(count, items.length)).map(
    (index) => items[Math.floor((index * items.length) / Math.min(count, items.length))],
  );

/** Each liked photo beside others of its day, so that what is learned is the choice and not the day. */
const pairUp = (photos: MemoryPhoto[]) => {
  const pairs: Pair[] = [];
  for (const day of Object.values(groupBy(photos, ({ day }) => day))) {
    const liked = day.filter((photo) => isLiked(photo));
    const passedOver = day.filter(
      (photo) =>
        !isLiked(photo) &&
        liked.every(({ takenAt }) => Math.abs(takenAt.getTime() - photo.takenAt.getTime()) > SAME_SHOT_MS),
    );
    if (liked.length === 0 || passedOver.length < MIN_PASSED_OVER) {
      continue;
    }
    const others = evenly(passedOver, Math.min(passedOver.length, COMPARISONS * liked.length));
    const weight = Math.min(liked.length, FULL_DAY) / liked.length;
    for (const [index, photo] of liked.entries()) {
      for (const turn of range(COMPARISONS)) {
        pairs.push({ liked: photo, other: others[(index * COMPARISONS + turn) % others.length], weight });
      }
    }
  }
  return pairs;
};

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let total = 0;
  for (let index = 0; index < a.length; index++) {
    total += a[index] * b[index];
  }
  return total;
};

const unit = (embedding: number[]) => {
  const length = Math.sqrt(dot(embedding, embedding));
  return Float64Array.from(embedding, (value) => value / length);
};

/** Logistic regression on the differences within pairs, for a few steps only, which keeps it from learning them by heart. */
const learnDirection = (pairs: Pair[], embeddings: Embeddings) => {
  const examples = pairs.flatMap(({ liked, other, weight }) => {
    const [a, b] = [embeddings.get(liked.id), embeddings.get(other.id)];
    if (!a || !b) {
      return [];
    }
    const from = unit(b);
    return { weight, difference: unit(a).map((value, index) => value - from[index]) };
  });
  if (examples.length === 0) {
    return;
  }

  const total = sumBy(examples, ({ weight }) => weight);
  const direction = new Float64Array(examples[0].difference.length);
  for (let step = 0; step < STEPS; step++) {
    const change = new Float64Array(direction.length);
    for (const { weight, difference } of examples) {
      const pull = weight / total / (1 + Math.exp(dot(difference, direction)));
      for (let index = 0; index < change.length; index++) {
        change[index] += pull * difference[index];
      }
    }
    for (let index = 0; index < change.length; index++) {
      direction[index] += STEP_SIZE * change[index];
    }
  }
  return direction;
};

const spreadOf = (values: number[]) => {
  const mean = sumBy(values) / values.length;
  return { mean, deviation: Math.sqrt(sumBy(values, (value) => (value - mean) ** 2) / values.length) };
};

/**
Bends the shared score towards the photos a user has hearted or edited. It changes only the order within a kind, which
keeps its average and spread: people and pets are seldom edited, and must not lose out to scenery for that. Nothing is
learned from photos that may show a hidden person.
*/
export const learnTaste = async (
  shared: SharedAppeal,
  photos: MemoryPhoto[],
  loadEmbeddings: (assetIds: string[]) => Promise<Embeddings>,
): Promise<Appeal> => {
  const stills = stillsOf(photos).filter(({ mayShowHidden }) => !mayShowHidden);
  const kept = new Set(
    evenly(
      stills.filter((photo) => isLiked(photo)),
      MAX_LIKED,
    ),
  );
  const pairs = pairUp(stills.filter((photo) => !isLiked(photo) || kept.has(photo)));
  if (new Set(pairs.map(({ liked }) => liked.id)).size < MIN_LIKED) {
    return shared;
  }

  const sample = evenly(stills, SAMPLE_SIZE).map(({ id }) => id);
  const ids = new Set([...sample, ...pairs.flatMap(({ liked, other }) => [liked.id, other.id])]);
  const embeddings = await loadEmbeddings([...ids]);
  const direction = learnDirection(pairs, embeddings);
  if (!direction) {
    return shared;
  }

  const scored = sample.flatMap((id) => {
    const embedding = embeddings.get(id);
    return embedding
      ? { kind: shared.kindOf(embedding), score: shared.score(embedding), taste: dot(unit(embedding), direction) }
      : [];
  });
  const bends = new Map<Kind, (score: number, taste: number) => number>();
  for (const members of Object.values(groupBy(scored, ({ kind }) => kind))) {
    const score = spreadOf(members.map(({ score }) => score));
    const taste = spreadOf(members.map(({ taste }) => taste));
    if (members.length < MIN_SAMPLE || taste.deviation === 0) {
      continue;
    }
    const strength = (TASTE_WEIGHT * score.deviation) / taste.deviation;
    const mixed = spreadOf(members.map((member) => member.score + strength * member.taste));
    bends.set(
      members[0].kind,
      (own, liking) => score.mean + ((own + strength * liking - mixed.mean) * score.deviation) / mixed.deviation,
    );
  }

  const score: Score = (embedding) => {
    const own = shared.score(embedding);
    return bends.get(shared.kindOf(embedding))?.(own, dot(unit(embedding), direction)) ?? own;
  };
  return shared.withScore(score);
};
