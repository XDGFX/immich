import { cosineSimilarity } from 'src/memories/embeddings.js';

const PAPER = ['a screenshot', 'a label with small printed text', 'a page of printed text', 'a ticket'];
const PICTURES = [
  'a photo',
  'a photo of people',
  'a landscape',
  'a photo of food',
  'a photo of an animal',
  'a building',
  'a room',
  'a vehicle',
  'a tool or machine part',
  'a street',
  'an object on a table',
  'a road sign',
  'an information board',
  'a shop shelf',
  'a painting',
];
/** how much closer to paper than to any picture, in cosine similarity; set high, as losing a good photo is the worse mistake */
export const PAPERWORK_MARGIN = 0.015;
/** long enough for the server to load the model */
const TIMEOUT_MS = 60 * 1000;

/** Whether an image embedding looks like a receipt, label, document or screenshot. */
export type PaperworkCheck = (embedding: number[]) => boolean;

const closest = (embedding: number[], texts: number[][]) =>
  Math.max(...texts.map((text) => cosineSimilarity(embedding, text)));

const encodePrompts = async (encode: (text: string) => Promise<string>): Promise<PaperworkCheck> => {
  const encodeAll = async (texts: string[]) => {
    const embeddings: number[][] = [];
    for (const text of texts) {
      embeddings.push(JSON.parse(await encode(text)) as number[]);
    }
    return embeddings;
  };
  const paper = await encodeAll(PAPER);
  const pictures = await encodeAll(PICTURES);
  return (embedding) => closest(embedding, paper) - closest(embedding, pictures) >= PAPERWORK_MARGIN;
};

const nothingIsPaperwork: PaperworkCheck = () => false;

/** Never rejects or hangs: without the prompts, nothing counts as paperwork and cards are made as they would be without it. */
export const loadPaperworkCheck = async (
  encode: (text: string) => Promise<string>,
  { onFailure }: { onFailure: (error: unknown) => void },
): Promise<PaperworkCheck> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Machine learning took too long')), TIMEOUT_MS);
  });
  try {
    return await Promise.race([encodePrompts(encode), timeout]);
  } catch (error) {
    onFailure(error);
    return nothingIsPaperwork;
  } finally {
    clearTimeout(timer);
  }
};
