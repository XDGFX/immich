import { groupBy, sortBy, uniq, uniqBy } from 'lodash-es';
import { AssetType } from 'src/enum.js';
import { readLook } from 'src/memories/cover.js';
import { isAppEdit } from 'src/memories/edit-apps.js';
import type { MemoryAlbum, MemoryPhoto } from 'src/memories/memory-kind.js';
import { tidyName } from 'src/memories/titles.js';
import type { MemoryRepository } from 'src/repositories/memory.repository.js';
import { mimeTypes } from 'src/utils/mime-types.js';

type AssetRow = Awaited<ReturnType<MemoryRepository['getLibraryAssets']>>[number];
type AlbumRow = Awaited<ReturnType<MemoryRepository['getLibraryAlbums']>>[number];
type PersonRow = Awaited<ReturnType<MemoryRepository['getLibraryPeople']>>[number];

const placeName = (name?: string | null) => tidyName(name ?? '') || null;

/** Exposure times are stored as text, such as "1/60" or "0.5". */
const readSeconds = (exposureTime: string | null) => {
  const [value, divisor = 1] = (exposureTime ?? '').split('/').map(Number);
  return value / divisor > 0 ? value / divisor : null;
};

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
  const facesByAsset = groupBy(
    faces.map((face) => ({ ...face, name: tidyName(face.name) })).filter(({ name, isHidden }) => name || isHidden),
    ({ assetId }) => assetId,
  );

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
      assetIds: members.map(({ id }) => id),
      takenAt: shown.localDateTime,
      day: shown.localDateTime.toISOString().slice(0, 10),
      isVideo: shown.type === AssetType.Video,
      isCamera,
      isFavorite,
      isEdited: members.some((member) => isAppEdit(member)),
      rating: shown.rating,
      latitude: place?.latitude ?? null,
      longitude: place?.longitude ?? null,
      city: placeName(place?.city),
      state: placeName(place?.state),
      country: placeName(place?.country),
      duplicateId: shown.duplicateId,
      people,
      look: readLook(shown.thumbhash),
      exposureSeconds: readSeconds(shown.exposureTime),
    });
  }

  return sortBy(photos, ({ takenAt }) => takenAt.getTime());
};

/** An album may hold any file of a shot, so its photos are found by all of them. */
export const buildAlbums = (rows: AlbumRow[], photos: MemoryPhoto[]): MemoryAlbum[] => {
  const photoOf = new Map(photos.flatMap((photo) => photo.assetIds.map((id) => [id, photo] as const)));
  return rows.map(({ id, albumName, assetIds }) => ({
    id,
    name: tidyName(albumName),
    photos: sortBy(uniq(assetIds.map((assetId) => photoOf.get(assetId)).filter((photo) => !!photo)), ({ takenAt }) =>
      takenAt.getTime(),
    ),
  }));
};
