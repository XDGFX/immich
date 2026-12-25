import { maxBy, sumBy } from 'lodash-es';
import { closest, cosineSimilarity } from 'src/memories/embeddings.js';
import { encodeAll, orElse, type EncodeText } from 'src/memories/prompts.js';

/** What a photo is mostly of. Taste is learned for each kind apart, as people edit scenery far more than they do a snap of a friend. */
export enum Kind {
  Other,
  People,
  Pets,
}

/** Fitted together, so one weight says little alone; they add up to 0. */
const PROMPTS: [text: string, weight: number, kind?: Kind][] = [
  ['an adventure outdoors', 12.8],
  ['a person smiling', 10, Kind.People],
  ['a dog', 7.7, Kind.Pets],
  ['a cat', 7.7, Kind.Pets],
  ['a waterfall', 6.5],
  ['a famous landmark', 4.9],
  ['a celebration', 3.9],
  ['a historic building', 3.4],
  ['a dramatic sunset', 2.9],
  ['a portrait of a person', 2, Kind.People],
  ['a beautiful landscape', 2],
  ['a starry night sky', 1.2],
  ['a wild animal', 1.1],
  ['sunlight through tall trees', 1],
  ['people having fun together', 1, Kind.People],
  ['mountains and a lake', 0.5],
  ['a car in a mountain landscape', 0.5],
  ['a well composed photograph', 0.3],
  ['a repair in progress', -0.5],
  ['a receipt', -0.5],
  ['a product label', -0.5],
  ['a hand holding a small object', -0.5],
  ['a computer screen', -0.5],
  ['a car engine', -0.5],
  ['a cloudy grey sky', -1.5],
  ['a parked car', -3.6],
  ['a video game on a monitor', -3.9],
  ['a damaged surface', -3.9],
  ['an insect', -4],
  ['dull undergrowth', -9.6],
  ['a photo of nothing in particular', -9.8],
  ['a blurry photo', -9.9],
  ['a blank grey picture', -9.9],
  ['a printed document', -10.3],
];
const BASE = 1.8;
/** what any photo is close to, whatever a card is about */
const NEUTRAL = ['a photo', 'a photo of people', 'a room', 'a photo of food', 'a photo of a dog', 'a landscape'];
/** a photo of the subject gains about half a point, and one of something else loses as much */
const SUBJECT_WEIGHT = 10;

export type Score = (embedding: number[]) => number;

/** How well photos would suit a card, on a scale from about 0 for a poor one to 2 for a good one. */
export type Appeal = {
  /** scores for one card; with no texts about its subject, only the photo itself counts */
  scorerFor(about?: string[]): Promise<Score>;
};

/** Appeal to anyone, from which one user's taste can be learned. */
export type SharedAppeal = Appeal & {
  score: Score;
  kindOf(embedding: number[]): Kind;
  /** the same, but with another score for the photo itself */
  withScore(score: Score): Appeal;
};

const encodePrompts = async (encode: EncodeText, onFailure: (error: unknown) => void): Promise<SharedAppeal> => {
  const texts = await encodeAll(
    encode,
    PROMPTS.map(([text]) => text),
  );
  const prompts = PROMPTS.map(([, weight, kind = Kind.Other], index) => ({ weight, kind, text: texts[index] }));
  const score: Score = (embedding) =>
    BASE + sumBy(prompts, ({ weight, text }) => weight * cosineSimilarity(embedding, text));

  const withScore = (score: Score): Appeal => ({
    scorerFor(about = []) {
      if (about.length === 0) {
        return Promise.resolve(score);
      }
      const scoreSubject = async (): Promise<Score> => {
        const subject = await encodeAll(encode, about);
        const neutral = await encodeAll(encode, NEUTRAL);
        return (embedding) =>
          score(embedding) + SUBJECT_WEIGHT * (closest(embedding, subject) - closest(embedding, neutral));
      };
      return orElse(scoreSubject(), score, onFailure);
    },
  });

  return {
    ...withScore(score),
    score,
    kindOf: (embedding) => maxBy(prompts, ({ text }) => cosineSimilarity(embedding, text))!.kind,
    withScore,
  };
};

/** Undefined when machine learning can't be used, and photos are then chosen without it. */
export const loadAppeal = (
  encode: EncodeText,
  { onFailure }: { onFailure: (error: unknown) => void },
): Promise<SharedAppeal | undefined> =>
  orElse<SharedAppeal | undefined>(encodePrompts(encode, onFailure), undefined, onFailure);
