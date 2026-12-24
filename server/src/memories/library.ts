import { groupBy, sortBy, uniqBy } from 'lodash-es';
import { AssetType } from 'src/enum.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import type { MemoryRepository } from 'src/repositories/memory.repository.js';
import { mimeTypes } from 'src/utils/mime-types.js';

type AssetRow = Awaited<ReturnType<MemoryRepository['getLibraryAssets']>>[number];
type PersonRow = Awaited<ReturnType<MemoryRepository['getLibraryPeople']>>[number];

const cameraOf = ({ make, model }: AssetRow) => !!(make || model);

/** The files of one shot, such as a raw and its JPEG, share a time and a camera even when they are not stacked. */
const shotOf = ({ stackId, localDateTime, type, make, model }: AssetRow) =>
  stackId ?? `${localDateTime.getTime()}:${type}:${make}:${model}`;

const shownOf = (members: AssetRow[]) =>
  members.find(({ id, primaryAssetId }) => id === primaryAssetId) ??
  sortBy(
    members,
    ({ isFavorite }) => !isFavorite,
    ({ originalFileName }) => mimeTypes.isRaw(originalFileName),
    ({ createdAt }) => -createdAt.getTime(),
  )[0];

/** One entry for each shot worth showing, oldest first. */
export const buildPhotos = (rows: AssetRow[], faces: PersonRow[]): MemoryPhoto[] => {
  const facesByAsset = groupBy(faces, ({ assetId }) => assetId);

  const photos: MemoryPhoto[] = [];
  for (const members of Object.values(groupBy(rows, (row) => shotOf(row)))) {
    const shown = shownOf(members);
    const memberFaces = members.flatMap(({ id }) => facesByAsset[id] ?? []);
    if (memberFaces.some(({ isHidden }) => isHidden)) {
      continue;
    }

    const people = uniqBy(
      sortBy(memberFaces, ({ faceArea }) => -faceArea),
      ({ personGroupId }) => personGroupId,
    ).map(({ personGroupId, name, faceArea }) => ({ id: personGroupId, name, faceArea }));
    const place = [shown, ...members].find(({ latitude, longitude }) => latitude !== null && longitude !== null);
    const isFavorite = members.some(({ isFavorite }) => isFavorite);
    const isCamera = members.some((member) => cameraOf(member));
    if (!isCamera && !isFavorite && !place && people.length === 0) {
      continue;
    }

    photos.push({
      id: shown.id,
      takenAt: shown.localDateTime,
      day: shown.localDateTime.toISOString().slice(0, 10),
      uploadedAt: shown.createdAt,
      isVideo: shown.type === AssetType.Video,
      isCamera,
      isFavorite,
      rating: shown.rating,
      latitude: place?.latitude ?? null,
      longitude: place?.longitude ?? null,
      city: place?.city ?? null,
      state: place?.state ?? null,
      country: place?.country ?? null,
      duplicateId: shown.duplicateId,
      people,
    });
  }

  return sortBy(photos, ({ takenAt }) => takenAt.getTime());
};
