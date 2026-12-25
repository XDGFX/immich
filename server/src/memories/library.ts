import { groupBy, partition, sortBy, uniq, uniqBy } from 'lodash-es';
import { AssetType } from 'src/enum.js';
import { findAccountHolder } from 'src/memories/account-holder.js';
import { findAlbumEvents } from 'src/memories/album-events.js';
import { readLook } from 'src/memories/cover.js';
import { isAppEdit } from 'src/memories/edit-apps.js';
import { findFamiliarPlaces } from 'src/memories/familiar-places.js';
import {
  MAX_HIDDEN_FACE_DISTANCE,
  MIN_HIDDEN_PHOTOS,
  isOutingWithHidden,
  newCompanionCheck,
  newCompanyCheck,
  newNearbyCheck,
  type Sighting,
} from 'src/memories/hidden-people.js';
import { findTrips } from 'src/memories/kinds/trip.js';
import type { MemoryAlbum, MemoryLibrary, MemoryPhoto } from 'src/memories/memory-kind.js';
import { newPeopleFinder, type PeopleFinder } from 'src/memories/people-finder.js';
import type { EncodeText } from 'src/memories/prompts.js';
import { tidyName } from 'src/memories/titles.js';
import type { MemoryRepository } from 'src/repositories/memory.repository.js';
import type { UserRepository } from 'src/repositories/user.repository.js';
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
      mayShowHidden: false,
      isWithHidden: false,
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

type HiddenRows = {
  sightings: Sighting[];
  /** the files in which any face was found */
  withFaces: { assetId: string }[];
};

/** Leaves out photos of hidden people, and marks those that may show them or are from an outing with them. */
export const withoutHidden = async (
  all: MemoryPhoto[],
  { sightings, withFaces }: HiddenRows,
  findPeople: PeopleFinder,
): Promise<MemoryPhoto[]> => {
  const hiddenIds = new Set(sightings.map(({ assetId }) => assetId));
  const faceIds = new Set(withFaces.map(({ assetId }) => assetId));
  const photos = all.filter(({ assetIds }) => assetIds.every((id) => !hiddenIds.has(id)));

  const nearby = photos.filter(newNearbyCheck(sightings));
  const [withFace, others] = partition(nearby, ({ assetIds }) => assetIds.some((id) => faceIds.has(id)));
  const peopleIds = await findPeople(others.map(({ id }) => id));
  const doubtful = new Set([...withFace, ...others.filter(({ id }) => peopleIds.has(id))]);
  const isWithHidden = newCompanyCheck(sightings);
  return photos.map((photo) => ({
    ...photo,
    mayShowHidden: doubtful.has(photo),
    isWithHidden: isWithHidden(photo),
  }));
};

/** Marks all of a trip or event with a hidden person, so that a quiet day of it isn't a card of its own. */
export const markOutings = (library: MemoryLibrary, sightings: Sighting[]): MemoryPhoto[] => {
  const hasCompanion = newCompanionCheck(sightings);
  const outings = [...findTrips(library), ...findAlbumEvents(library).editions.map(({ photos }) => photos)];
  const marked = new Set(
    outings
      .filter((photos) => isOutingWithHidden(photos) || hasCompanion(photos))
      .flat()
      .map(({ id }) => id),
  );
  return library.photos.map((photo) => (marked.has(photo.id) ? { ...photo, isWithHidden: true } : photo));
};

type Repositories = {
  memory: Pick<
    MemoryRepository,
    'getLibraryAssets' | 'getLibraryPeople' | 'getLibraryAlbums' | 'getHiddenSightings' | 'getWithFaces' | 'getCloserTo'
  >;
  user: Pick<UserRepository, 'get'>;
};

/** What the user's cards may be made from, and the ids of photos of hidden people. */
export const loadLibrary = async (
  { memory, user }: Repositories,
  ownerId: string,
  { encode, onFailure }: { encode?: EncodeText; onFailure: (error: unknown) => void },
): Promise<{ library: MemoryLibrary; hiddenIds: ReadonlySet<string> }> => {
  const [owner, assets, faces, albums, sightings, withFaces] = await Promise.all([
    user.get(ownerId, { withDeleted: false }),
    memory.getLibraryAssets(ownerId),
    memory.getLibraryPeople(ownerId),
    memory.getLibraryAlbums(ownerId),
    memory.getHiddenSightings(ownerId, { minPhotos: MIN_HIDDEN_PHOTOS, maxDistance: MAX_HIDDEN_FACE_DISTANCE }),
    memory.getWithFaces(ownerId),
  ]);
  const known = await withoutHidden(
    buildPhotos(assets, faces),
    { sightings, withFaces },
    newPeopleFinder(memory, encode, onFailure),
  );
  const familiarPlaces = findFamiliarPlaces(known);
  const photos = markOutings({ photos: known, albums: buildAlbums(albums, known), familiarPlaces }, sightings);
  return {
    library: {
      photos,
      albums: buildAlbums(albums, photos),
      familiarPlaces,
      accountHolderId: owner && findAccountHolder(owner.name, faces),
    },
    hiddenIds: new Set(sightings.map(({ assetId }) => assetId)),
  };
};
