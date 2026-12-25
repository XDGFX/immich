import { chooseCover } from 'src/memories/cover.js';
import { withoutCompany } from 'src/memories/hidden-people.js';
import { personYear, spotlight, throughTheYears, youTwo } from 'src/memories/kinds/people.js';
import { KINDS_ABOUT_DAYS, type MemoryPhoto } from 'src/memories/memory-kind.js';
import type { MemoryRepository } from 'src/repositories/memory.repository.js';
import type { CollectionData } from 'src/types.js';

const kindsAboutPerson = new Set<string>([personYear, spotlight, throughTheYears, youTwo].map(({ name }) => name));

/** A card's data without the person its title names; undefined when the whole card is about them. */
export const withoutPerson = ({ personId: _, ...data }: CollectionData): CollectionData | undefined => {
  const { subtitle, ...rest } = data;
  return kindsAboutPerson.has(data.kind) || !subtitle ? undefined : { ...rest, title: subtitle };
};

/** The photos a card may keep; undefined when it should go. */
const allowedOn = (kind: string, photos: MemoryPhoto[]) => {
  if (kindsAboutPerson.has(kind)) {
    return photos.filter(({ mayShowHidden }) => !mayShowHidden);
  }
  return KINDS_ABOUT_DAYS.has(kind) && photos.length > 0 ? withoutCompany(photos) : photos;
};

type CardRepository = Pick<
  MemoryRepository,
  'getUnsaved' | 'removeAssetIds' | 'update' | 'deleteUnsaved' | 'deleteEmpty'
>;

type Shown = { library: { photos: MemoryPhoto[] }; hiddenIds: ReadonlySet<string> };

/** Holds the owner's unsaved cards to what a new one may show: takes photos out, changes covers and deletes cards. */
export const hideFromCards = async (
  repository: CardRepository,
  ownerId: string,
  { library, hiddenIds }: Shown,
): Promise<{ changed: string[]; deleted: string[] }> => {
  const photoOf = new Map(
    library.photos.flatMap((photo) => photo.assetIds.map((id) => [id, { ...photo, id }] as const)),
  );
  const unwanted: string[] = [];
  const changed: string[] = [];
  for (const { id, data, assetIds } of await repository.getUnsaved(ownerId)) {
    const { kind, coverAssetId } = data as CollectionData;
    const known = assetIds.map((assetId) => photoOf.get(assetId)).filter((photo) => !!photo);
    const allowed = allowedOn(kind, known);
    if (!allowed) {
      unwanted.push(id);
      continue;
    }

    const allowedIds = new Set(allowed.map(({ id }) => id));
    const removed = assetIds.filter((id) => hiddenIds.has(id) || (photoOf.has(id) && !allowedIds.has(id)));
    const isCoverHidden =
      !!coverAssetId && (removed.includes(coverAssetId) || !!photoOf.get(coverAssetId)?.mayShowHidden);
    if (removed.length === 0 && !isCoverHidden) {
      continue;
    }

    if (isCoverHidden) {
      const cover = chooseCover(allowed);
      if (!cover) {
        unwanted.push(id);
        continue;
      }
      await repository.update(id, { data: { ...data, coverAssetId: cover.id } });
    }
    await repository.removeAssetIds(id, removed);
    changed.push(id);
  }

  const gone = [...(await repository.deleteUnsaved(unwanted)), ...(await repository.deleteEmpty(changed))];
  const deleted = gone.map(({ id }) => id);
  return { changed: changed.filter((id) => !deleted.includes(id)), deleted };
};
