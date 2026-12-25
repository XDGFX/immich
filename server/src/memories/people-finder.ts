import { encodeAll, orElse, type EncodeText } from 'src/memories/prompts.js';
import type { MemoryRepository } from 'src/repositories/memory.repository.js';

const PEOPLE = [
  'a photo of a person',
  'a photo of people',
  'a photo of two people',
  'a selfie',
  'a person seen from behind',
  'a group of friends',
  'a portrait',
  'a couple',
];
const NOBODY = [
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
  'an aircraft',
  'a boat',
  'a plant or flowers',
  'the sky',
  'a screenshot',
  'a page of printed text',
  'a beach with nobody on it',
  'a museum exhibit',
];
/** finds 97% of photos with a large face, as missing someone is the worse mistake */
const PEOPLE_MARGIN = -0.01;

/** Which pictures show people, going by what they look like, as a face turned away or cut off isn't found. */
export type PeopleFinder = (assetIds: string[]) => Promise<ReadonlySet<string>>;

/** Without `encode` it finds nobody. If that fails, every picture may show people. */
export const newPeopleFinder =
  (
    repository: Pick<MemoryRepository, 'getCloserTo'>,
    encode: EncodeText | undefined,
    onFailure: (error: unknown) => void,
  ): PeopleFinder =>
  async (assetIds) => {
    if (!encode || assetIds.length === 0) {
      return new Set();
    }
    const search = async () => {
      const to = await encodeAll(encode, PEOPLE);
      const than = await encodeAll(encode, NOBODY);
      const rows = await repository.getCloserTo(assetIds, {
        to: to.map((embedding) => JSON.stringify(embedding)),
        than: than.map((embedding) => JSON.stringify(embedding)),
        margin: PEOPLE_MARGIN,
      });
      return new Set(rows.map(({ id }) => id));
    };
    return orElse(search(), new Set(assetIds), onFailure);
  };
