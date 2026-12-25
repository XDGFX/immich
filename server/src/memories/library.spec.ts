import { AssetType } from 'src/enum.js';
import { MIN_HIDDEN_PHOTOS } from 'src/memories/hidden-people.js';
import { buildAlbums, buildPhotos, markOutings, withoutHidden } from 'src/memories/library.js';
import { memoryContext } from 'test/factories/memory-context.factory.js';
import { livingAt, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

type Rows = Parameters<typeof buildPhotos>;

let second = 0;
const row = (id: string, overrides: Partial<Rows[0][number]> = {}): Rows[0][number] => ({
  id,
  type: AssetType.Image,
  localDateTime: new Date(Date.UTC(2019, 2, 4, 23, 30, second++ % 60)),
  createdAt: new Date('2019-03-05T00:00:00.000Z'),
  isFavorite: false,
  software: null,
  originalFileName: `${id}.jpg`,
  duplicateId: null,
  stackId: null,
  primaryAssetId: null,
  thumbhash: null,
  exposureTime: null,
  make: 'Canon',
  model: null,
  rating: null,
  latitude: null,
  longitude: null,
  city: null,
  state: null,
  country: null,
  ...overrides,
});
const face = (assetId: string, overrides: Partial<Rows[1][number]> = {}): Rows[1][number] => ({
  assetId,
  personGroupId: 'alice',
  name: 'Alice',
  isHidden: false,
  faceArea: 0.1,
  ...overrides,
});

describe('buildPhotos', () => {
  it('should use the day where the photo was taken', () => {
    expect(buildPhotos([row('a')], [])).toEqual([expect.objectContaining({ id: 'a', day: '2019-03-04' })]);
  });

  it.each([
    ['a photo app', { software: 'Adobe Lightroom 9.5.0 (Android)' }, true],
    ['a camera', { software: 'HDR+ 1.0.540104767zd' }, false],
    [
      'a photo app that keeps the raw',
      { software: 'Adobe Lightroom 9.5.0 (Android)', originalFileName: 'a.dng' },
      false,
    ],
  ])('should tell by any file of a shot whether it was edited: written by %s', (_, written, isEdited) => {
    const stack = { stackId: 'stack', primaryAssetId: 'shown' };

    const [photo] = buildPhotos([row('shown', stack), row('other', { ...stack, ...written })], []);

    expect(photo.isEdited).toBe(isEdited);
  });

  it('should stand one photo for a stack, with what is known about any of it', () => {
    const stack = { stackId: 'stack', primaryAssetId: 'edit' };
    const photos = buildPhotos(
      [row('raw', { ...stack, ...places.bergen, isFavorite: true }), row('edit', stack)],
      [face('raw')],
    );

    expect(photos).toEqual([
      expect.objectContaining({
        id: 'edit',
        isFavorite: true,
        city: 'Bergen',
        people: [expect.objectContaining({ name: 'Alice' })],
      }),
    ]);
  });

  it('should count one shot saved as several unstacked files once, preferring one that is not raw', () => {
    const localDateTime = new Date('2019-03-04T12:00:00.000Z');
    const photos = buildPhotos(
      [
        row('raw', { localDateTime, ...places.bergen, originalFileName: 'shot.dng' }),
        row('jpeg', { localDateTime }),
        row('video', { localDateTime, type: AssetType.Video }),
      ],
      [],
    );

    expect(photos).toEqual([
      expect.objectContaining({ id: 'jpeg', city: 'Bergen' }),
      expect.objectContaining({ id: 'video' }),
    ]);
  });

  it('should keep shots from two cameras at the same time', () => {
    const localDateTime = new Date('2019-03-04T12:00:00.000Z');

    expect(buildPhotos([row('a', { localDateTime }), row('b', { localDateTime, make: 'Nikon' })], [])).toHaveLength(2);
  });

  it('should leave out photos of hidden people', () => {
    expect(buildPhotos([row('a'), row('b')], [face('a', { isHidden: true })]).map(({ id }) => id)).toEqual(['b']);
  });

  it('should leave out pictures that did not come from a camera, unless they matter', () => {
    const saved = { make: null };
    const photos = buildPhotos(
      [row('screenshot', saved), row('favourite', { ...saved, isFavorite: true }), row('person', saved)],
      [face('person')],
    );

    expect(photos.map(({ id }) => id)).toEqual(['favourite', 'person']);
  });

  it('should list a person once, by their largest face', () => {
    const [photo] = buildPhotos([row('a')], [face('a', { faceArea: 0.1 }), face('a', { faceArea: 0.4 })]);

    expect(photo.people).toEqual([{ id: 'alice', name: 'Alice', faceArea: 0.4 }]);
  });

  it.each([
    ['1/60', 1 / 60],
    ['0.5', 0.5],
    ['2', 2],
    ['0', null],
    ['unknown', null],
    [null, null],
  ])('should read an exposure time of %s', (exposureTime, seconds) => {
    expect(buildPhotos([row('a', { exposureTime })], [])[0].exposureSeconds).toBe(seconds);
  });

  it('should tidy the spaces in names of people and places', () => {
    const [photo] = buildPhotos(
      [row('a', { ...places.bergen, city: ' Bergen ', state: 'West  land', country: ' ' })],
      [face('a', { name: ' Alice  Berg ' }), face('a', { personGroupId: 'nobody', name: ' ' })],
    );

    expect(photo).toMatchObject({ city: 'Bergen', state: 'West land', country: null });
    expect(photo.people.map(({ name }) => name)).toEqual(['Alice Berg']);
  });
});

describe('buildAlbums', () => {
  it('should tidy the spaces in a name', () => {
    expect(buildAlbums([{ id: 'album', albumName: ' Lantern  Fair ', assetIds: [] }], [])[0].name).toBe('Lantern Fair');
  });

  it('should find a shot by any of its files, and count it once', () => {
    const stack = { stackId: 'stack', primaryAssetId: 'edit' };
    const photos = buildPhotos([row('raw', stack), row('edit', stack), row('other')], []);

    const [album] = buildAlbums(
      [{ id: 'album', albumName: 'Lantern Fair', assetIds: ['raw', 'edit', 'gone'] }],
      photos,
    );

    expect(album.name).toBe('Lantern Fair');
    expect(album.photos.map(({ id }) => id)).toEqual(['edit']);
  });
});

describe('withoutHidden', () => {
  const at = (time: string) => ({ localDateTime: new Date(`2019-03-05T${time}:00.000Z`) });
  const sighting = { assetId: 'raw', personGroupId: 'hidden', type: AssetType.Image, make: 'Google', ...at('12:00') };
  const stack = { stackId: 'stack', primaryAssetId: 'edit' };
  const photos = buildPhotos(
    [
      row('raw', { ...at('12:00'), ...stack }),
      row('edit', { ...at('12:00'), ...stack }),
      row('face', at('13:00')),
      row('from behind', at('14:00')),
      row('view', at('15:00')),
      row('later', { localDateTime: new Date('2019-03-09T12:00:00.000Z') }),
    ],
    [],
  );
  const rows = { sightings: [sighting], withFaces: [{ assetId: 'face' }, { assetId: 'later' }] };

  it("should leave out a hidden person's photo that no camera dated, but mark nothing near it", async () => {
    const saved = { ...rows, sightings: [{ ...sighting, make: null }] };

    const shown = await withoutHidden(photos, saved, (ids) => Promise.resolve(new Set(ids)));

    expect(shown).toHaveLength(photos.length - 1);
    expect(shown.some(({ assetIds }) => assetIds.includes(sighting.assetId))).toBe(false);
    expect(shown.some(({ mayShowHidden }) => mayShowHidden)).toBe(false);
  });

  it('should leave out a shot when any of its files shows a hidden person, and mark the photos of people near it', async () => {
    const shown = await withoutHidden(photos, rows, (ids) =>
      Promise.resolve(new Set(ids.filter((id) => id === 'from behind'))),
    );

    expect(shown.map(({ id, mayShowHidden }) => [id, mayShowHidden])).toEqual([
      ['face', true],
      ['from behind', true],
      ['view', false],
      ['later', false],
    ]);
  });
});

const seen = (day: string, assetId: string) => ({
  assetId,
  personGroupId: 'hidden',
  localDateTime: new Date(`${day}T12:00:00Z`),
  type: AssetType.Image,
  make: 'Google',
});

describe('markOutings', () => {
  it('should mark the quiet days of a trip with a hidden person, and nothing else', () => {
    const trip = [
      ...memoryPhotos('2019-06-05', 14, { ...places.porto, isWithHidden: true }),
      ...memoryPhotos('2019-06-06', 10, places.porto),
    ];
    const other = [...memoryPhotos('2019-09-04', 14, places.lisbon), ...memoryPhotos('2019-09-05', 10, places.lisbon)];
    const { library } = memoryContext('2025-06-05', [
      ...livingAt(places.oslo, '2019-01-01', '2019-12-31'),
      ...trip,
      ...other,
    ]);

    const marked = markOutings(library, []).filter(({ isWithHidden }) => isWithHidden);

    expect(marked.map(({ id }) => id)).toEqual(trip.map(({ id }) => id));
  });

  it('should mark a trip on which a hidden person is seen now and then, though few of its photos are from near them', () => {
    const days = ['2019-06-05', '2019-06-06', '2019-06-07', '2019-06-08', '2019-06-09'];
    const trip = days.flatMap((day) => memoryPhotos(day, 14, places.porto));
    const { library } = memoryContext('2025-06-05', [...livingAt(places.oslo, '2019-01-01', '2019-12-31'), ...trip]);
    const sightings = [
      ...[days[0], days[2], days[4]].map((day) => seen(day, day)),
      ...Array.from({ length: MIN_HIDDEN_PHOTOS }, (_, index) => seen('2018-01-01', `earlier ${index}`)),
    ];

    const marked = markOutings(library, sightings).filter(({ isWithHidden }) => isWithHidden);

    expect(marked.map(({ id }) => id)).toEqual(trip.map(({ id }) => id));
  });
});
