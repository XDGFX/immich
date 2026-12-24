import { closest } from 'src/memories/embeddings.js';
import { encodeAll, orElse, type EncodeText } from 'src/memories/prompts.js';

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

/** Whether an image embedding looks like a receipt, label, document or screenshot. */
export type PaperworkCheck = (embedding: number[]) => boolean;

const encodePrompts = async (encode: EncodeText): Promise<PaperworkCheck> => {
  const paper = await encodeAll(encode, PAPER);
  const pictures = await encodeAll(encode, PICTURES);
  return (embedding) => closest(embedding, paper) - closest(embedding, pictures) >= PAPERWORK_MARGIN;
};

const nothingIsPaperwork: PaperworkCheck = () => false;

/** Without the prompts, nothing counts as paperwork and cards are made as they would be without it. */
export const loadPaperworkCheck = (
  encode: EncodeText,
  { onFailure }: { onFailure: (error: unknown) => void },
): Promise<PaperworkCheck> => orElse(encodePrompts(encode), nothingIsPaperwork, onFailure);
