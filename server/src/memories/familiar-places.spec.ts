import { findFamiliarPlaces } from 'src/memories/familiar-places.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import { memoryDay } from 'test/factories/memory-context.factory.js';
import { livingAt, memoryPhoto, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

const everyDay = (place: Partial<MemoryPhoto>, from: string, days: number) =>
  Array.from({ length: days }, (_, index) => memoryDay(from).plus({ days: index }).toISODate()).flatMap((day) =>
    memoryPhotos(day, 3, place),
  );

/** whether each place counts as away on each day */
const awayFrom = (photos: MemoryPhoto[], day: string, ...at: Partial<MemoryPhoto>[]) => {
  const familiarPlaces = findFamiliarPlaces(photos);
  return at.map((place) => familiarPlaces.isAway(memoryPhoto(`${day}T12:00`, place)));
};

describe('familiar places', () => {
  it('should judge a place by how regularly it has photos, not by how many', () => {
    const photos = [
      ...livingAt(places.oslo, '2019-01-01', '2019-12-31'),
      ...memoryPhotos('2019-06-10', 500, places.porto, { minutes: 1 }),
    ];

    expect(awayFrom(photos, '2019-06-10', places.oslo, places.porto)).toEqual([false, true]);
  });

  it('should know several places at once', () => {
    const photos = [
      ...livingAt(places.oslo, '2018-01-01', '2019-12-31'),
      ...livingAt(places.porto, '2018-01-01', '2019-12-31').filter((_, index) => index % 4 === 0),
    ];

    expect(awayFrom(photos, '2019-01-10', places.oslo, places.porto, places.madrid)).toEqual([false, false, true]);
  });

  it('should keep both places familiar only while they overlap', () => {
    const photos = [
      ...livingAt(places.oslo, '2014-01-01', '2017-12-31'),
      ...livingAt(places.porto, '2016-01-01', '2019-12-31'),
    ];

    expect(awayFrom(photos, '2014-06-10', places.oslo, places.porto)).toEqual([false, true]);
    expect(awayFrom(photos, '2016-12-10', places.oslo, places.porto)).toEqual([false, false]);
    expect(awayFrom(photos, '2019-06-10', places.oslo, places.porto)).toEqual([true, false]);
  });

  describe('a move', () => {
    const photos = [
      ...livingAt(places.oslo, '2015-01-01', '2017-06-30'),
      ...livingAt(places.porto, '2017-07-01', '2020-12-31'),
    ];

    it('should change which place is away', () => {
      expect(awayFrom(photos, '2016-06-10', places.oslo, places.porto)).toEqual([false, true]);
      expect(awayFrom(photos, '2019-06-10', places.oslo, places.porto)).toEqual([true, false]);
    });

    it('should make neither end away while it happens', () => {
      expect(awayFrom(photos, '2017-06-20', places.oslo, places.porto)).toEqual([false, false]);
      expect(awayFrom(photos, '2017-07-10', places.oslo, places.porto)).toEqual([false, false]);
    });

    it('should remember both places afterwards', () => {
      const familiarPlaces = findFamiliarPlaces(photos);

      expect(familiarPlaces.isNearAny(places.oslo)).toBe(true);
      expect(familiarPlaces.isNearAny(places.porto)).toBe(true);
      expect(familiarPlaces.isNearAny(places.madrid)).toBe(false);
    });
  });

  describe('a long holiday', () => {
    const home = livingAt(places.oslo, '2017-01-01', '2020-12-31');

    it('should stay away after two months of photos every day', () => {
      const photos = [...home, ...everyDay(places.porto, '2019-06-03', 60)];

      expect(awayFrom(photos, '2019-06-03', places.porto)).toEqual([true]);
      expect(awayFrom(photos, '2019-08-01', places.porto)).toEqual([true]);
    });

    it('should stay away when it is repeated each year', () => {
      const photos = [
        ...home,
        ...['2018-06-10', '2019-06-10', '2020-06-10'].flatMap((from) => everyDay(places.porto, from, 40)),
      ];

      expect(awayFrom(photos, '2019-06-20', places.porto)).toEqual([true]);
      expect(awayFrom(photos, '2019-07-10', places.porto)).toEqual([true]);
    });

    it('should stay away when two short ones in a year each cross a month end', () => {
      const photos = [...home, ...everyDay(places.porto, '2019-03-28', 7), ...everyDay(places.porto, '2019-09-28', 7)];

      expect(awayFrom(photos, '2019-09-30', places.porto)).toEqual([true]);
    });
  });

  it('should keep a place familiar through a gap in its photos', () => {
    const photos = [
      ...livingAt(places.oslo, '2016-01-01', '2016-12-31'),
      ...livingAt(places.oslo, '2018-01-01', '2018-12-31'),
      ...livingAt(places.porto, '2016-01-01', '2018-12-31'),
    ];

    expect(awayFrom(photos, '2017-07-10', places.oslo, places.madrid)).toEqual([false, true]);
  });

  it('should use the places known before and after a long time without any', () => {
    const photos = [
      ...livingAt(places.oslo, '2010-01-01', '2010-12-31'),
      ...livingAt(places.porto, '2016-01-01', '2016-12-31'),
    ];

    expect(awayFrom(photos, '2012-06-10', places.oslo, places.porto, places.bergen)).toEqual([false, false, true]);
    expect(awayFrom(photos, '2019-06-10', places.oslo, places.porto)).toEqual([true, false]);
  });

  it('should not call a place within 100 km away', () => {
    const photos = livingAt(places.oslo, '2019-01-01', '2019-12-31');

    expect(awayFrom(photos, '2019-06-10', { latitude: 60.7, longitude: 10.75 })).toEqual([false]);
    expect(awayFrom(photos, '2019-06-10', { latitude: 60.9, longitude: 10.75 })).toEqual([true]);
  });

  it('should say nothing is away when no place is familiar', () => {
    expect(awayFrom(memoryPhotos('2019-06-10', 10, places.porto), '2019-06-10', places.oslo)).toEqual([false]);
  });

  it('should say a photo without a location is not away', () => {
    expect(awayFrom(livingAt(places.oslo, '2019-01-01', '2019-12-31'), '2019-06-10', {})).toEqual([false]);
  });
});
