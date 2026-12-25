import { sumBy } from 'lodash-es';
import { closest, cosineSimilarity } from 'src/memories/embeddings.js';
import { encodeAll, orElse, type EncodeText } from 'src/memories/prompts.js';

/** Fitted to photos marked good, ordinary or poor by eye; a weight of 0 still counts towards the average. */
const PROMPTS: [text: string, weight: number][] = [
  ['a portrait of a person', 10.5],
  ['a stunning view', 9.7],
  ['a famous landmark', 5.9],
  ['a dramatic sunset', 5.8],
  ['a cat', 5.5],
  ['a wild animal', 4.3],
  ['a birthday cake', 3.9],
  ['a celebration', 3.5],
  ['a well composed photograph', 2.9],
  ['people having fun together', 2.8],
  ['an adventure outdoors', 2.6],
  ['a group of friends smiling', 0],
  ['a festive meal shared with friends', 0],
  ['a floor', 0],
  ['a printed document', -2.6],
  ['a blurry photo', -3.2],
  ['a person seen from behind', -3.3],
  ['a shop shelf', -3.7],
  ['a damaged surface', -4],
  ['a hand holding a small object', -4.5],
  ['a cloudy grey sky', -5.1],
  ['a video game on a monitor', -5.2],
  ['an insect', -5.8],
  ['trees', -6.8],
];
const BASE = 0.79;
/** what any photo is close to, whatever a card is about */
const NEUTRAL = ['a photo', 'a photo of people', 'a room', 'a photo of food', 'a photo of a dog', 'a landscape'];
/** a photo of the subject gains about half a point, and one of something else loses as much */
const SUBJECT_WEIGHT = 10;

/** How well photos would suit a card, on a scale from about 0 for a poor one to 2 for a good one. */
export type Appeal = {
  /** scores for one card; with no texts about its subject, only the photo itself counts */
  scorerFor(about?: string[]): Promise<(embedding: number[]) => number>;
};

const encodePrompts = async (encode: EncodeText, onFailure: (error: unknown) => void): Promise<Appeal> => {
  const texts = await encodeAll(
    encode,
    PROMPTS.map(([text]) => text),
  );
  const average = sumBy(PROMPTS, ([, weight]) => weight) / PROMPTS.length;
  const score = (embedding: number[]) => {
    let total = BASE;
    for (const [index, [, weight]] of PROMPTS.entries()) {
      total += (weight - average) * cosineSimilarity(embedding, texts[index]);
    }
    return total;
  };

  return {
    scorerFor(about = []) {
      if (about.length === 0) {
        return Promise.resolve(score);
      }
      const scoreSubject = async () => {
        const subject = await encodeAll(encode, about);
        const neutral = await encodeAll(encode, NEUTRAL);
        return (embedding: number[]) =>
          score(embedding) + SUBJECT_WEIGHT * (closest(embedding, subject) - closest(embedding, neutral));
      };
      return orElse(scoreSubject(), score, onFailure);
    },
  };
};

/** Undefined when machine learning can't be used, and photos are then chosen without it. */
export const loadAppeal = (
  encode: EncodeText,
  { onFailure }: { onFailure: (error: unknown) => void },
): Promise<Appeal | undefined> => orElse<Appeal | undefined>(encodePrompts(encode, onFailure), undefined, onFailure);
