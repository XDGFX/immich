import { AssetType } from 'src/enum.js';
import { addDays } from 'src/memories/days.js';
import {
  MIN_COMPANION_DAYS,
  MIN_COMPANION_SHARE,
  MIN_COMPANY_SHARE,
  MIN_HIDDEN_PHOTOS,
  MIN_REGULAR_DAYS,
  NEARBY_DAYS,
  newCompanionCheck,
  newCompanyCheck,
  newNearbyCheck,
  withoutCompany,
  type Sighting,
} from 'src/memories/hidden-people.js';
import { daysFrom } from 'test/factories/memory-context.factory.js';
import { memoryPhotos } from 'test/factories/memory-photo.factory.js';

const seen = (takenAt: string, personGroupId = 'hidden', make: string | null = 'Google') => ({
  assetId: takenAt,
  personGroupId,
  localDateTime: new Date(takenAt),
  type: AssetType.Image,
  make,
});
const noon = (day: string) => `${day}T12:00:00Z`;
const isNear = (sightings: ReturnType<typeof seen>[], takenAt: string) =>
  newNearbyCheck(sightings)({ takenAt: new Date(takenAt) });

const photographed = (count: number) => Array.from({ length: count }, () => seen(noon('2019-03-05')));
const outing = (count: number, isWithHidden: boolean, mayShowHidden = false) =>
  memoryPhotos('2019-03-05', count, { isWithHidden, mayShowHidden });

const isWith = (count: number, takenAt: string) => newCompanyCheck(photographed(count))({ takenAt: new Date(takenAt) });

describe('newNearbyCheck', () => {
  it.each([
    ['2019-03-05T08:00:00Z', true],
    ['2019-03-06T01:00:00Z', true],
    ['2019-03-06T08:00:00Z', false],
    ['2019-03-04T20:00:00Z', false],
  ])('should take only the day and its night for someone seen once: %s', (takenAt, expected) => {
    expect(isNear([seen('2019-03-05T20:00:00Z')], takenAt)).toBe(expected);
  });

  it('should take the weeks before and after for someone seen on many days', () => {
    const days = daysFrom('2019-06-03', MIN_REGULAR_DAYS);
    const sightings = days.map((day) => seen(noon(day)));
    const [first, last] = [days[0], days.at(-1)!];

    expect(isNear(sightings, noon(addDays(first, -NEARBY_DAYS)))).toBe(true);
    expect(isNear(sightings, noon(addDays(last, NEARBY_DAYS)))).toBe(true);
    expect(isNear(sightings, noon(addDays(first, -NEARBY_DAYS - 1)))).toBe(false);
    expect(isNear(sightings, noon(addDays(last, NEARBY_DAYS + 1)))).toBe(false);
  });

  it('should not add up the days of different people', () => {
    const sightings = daysFrom('2019-06-03', MIN_REGULAR_DAYS).map((day, index) => seen(noon(day), `person ${index}`));

    expect(isNear(sightings, noon('2019-06-02'))).toBe(false);
  });

  it('should not go by the date of a picture that no camera dated', () => {
    const days = daysFrom('2019-06-03', MIN_REGULAR_DAYS);
    const sightings = days.map((day, index) => seen(noon(day), 'hidden', index === 0 ? null : 'Google'));

    expect(isNear(sightings, noon(days[0]))).toBe(false);
    expect(isNear(sightings, noon(days[1]))).toBe(true);
    expect(isNear(sightings, noon(addDays(days.at(-1)!, 1)))).toBe(false);
  });
});

/** days of an outing of two weeks, from the first to the last */
const spread = (days: number) => Array.from({ length: days }, (_, index) => Math.round((index * 13) / (days - 1)));

describe('newCompanionCheck', () => {
  const start = '2019-06-03';
  /** an outing with a photo each day, on which a hidden person is seen on some days, and often long before it */
  const isAlong = (
    length: number,
    daysIn: number[],
    { others = MIN_HIDDEN_PHOTOS, ...sighting }: Partial<Sighting> & { others?: number } = {},
  ) => {
    const sightings = [
      ...daysIn.map((day) => ({ ...seen(noon(addDays(start, day))), ...sighting })),
      ...Array.from({ length: others }, () => seen(noon('2018-01-01'))),
    ];
    const photos = daysFrom(start, length).map((day) => ({ takenAt: new Date(noon(day)) }));
    return newCompanionCheck(sightings)(photos);
  };
  it('should take someone seen now and then from start to end as having come along', () => {
    expect(isAlong(14, spread(MIN_COMPANION_DAYS))).toBe(true);
    expect(isAlong(14, spread(MIN_COMPANION_DAYS - 1))).toBe(false);
  });

  it('should not take someone who joined for a small part of a long outing', () => {
    const half = Math.ceil(14 * MIN_COMPANION_SHARE);

    expect(
      isAlong(
        14,
        daysFrom(start, half).map((_, day) => day + 3),
      ),
    ).toBe(true);
    expect(
      isAlong(
        14,
        daysFrom(start, half - 1).map((_, day) => day + 3),
      ),
    ).toBe(false);
  });

  it('should count only the days of the outing', () => {
    expect(isAlong(5, [-2, -1, 0, 5, 6])).toBe(false);
  });

  it('should ignore a stranger in a few photos', () => {
    expect(isAlong(5, [0, 2, 4], { others: MIN_HIDDEN_PHOTOS - 4 })).toBe(false);
  });

  it('should go by the date of a video without a camera, but not of a picture', () => {
    expect(isAlong(5, [0, 2, 4], { make: null, type: AssetType.Video })).toBe(true);
    expect(isAlong(5, [0, 2, 4], { make: null })).toBe(false);
  });

  it('should not add up the days of different people', () => {
    const people = ['one', 'two', 'three'].flatMap((id, index) => [
      seen(noon(addDays(start, index)), id),
      ...Array.from({ length: MIN_HIDDEN_PHOTOS }, () => seen(noon('2018-01-01'), id)),
    ]);

    expect(newCompanionCheck(people)(daysFrom(start, 3).map((day) => ({ takenAt: new Date(noon(day)) })))).toBe(false);
  });
});

describe('newCompanyCheck', () => {
  it('should take the hours around a photo of them, on either side', () => {
    expect(isWith(MIN_HIDDEN_PHOTOS, '2019-03-05T06:00:00Z')).toBe(true);
    expect(isWith(MIN_HIDDEN_PHOTOS, '2019-03-05T20:00:00Z')).toBe(true);
    expect(isWith(MIN_HIDDEN_PHOTOS, '2019-03-04T20:00:00Z')).toBe(false);
    expect(isWith(MIN_HIDDEN_PHOTOS, '2019-03-06T08:00:00Z')).toBe(false);
  });

  it('should ignore a stranger in a few photos', () => {
    expect(isWith(MIN_HIDDEN_PHOTOS - 1, noon('2019-03-05'))).toBe(false);
  });

  it('should take pictures that no camera dated as a sign of who they are, but not of when', () => {
    const saved = Array.from({ length: MIN_HIDDEN_PHOTOS - 1 }, () => seen(noon('2021-08-09'), 'hidden', null));
    const isWithHidden = newCompanyCheck([seen(noon('2019-03-05')), ...saved]);

    expect(isWithHidden({ takenAt: new Date(noon('2021-08-09')) })).toBe(false);
    expect(isWithHidden({ takenAt: new Date(noon('2019-03-05')) })).toBe(true);
  });
});

describe('withoutCompany', () => {
  it('should allow no card when they were there for much of it', () => {
    const share = Math.ceil(20 * MIN_COMPANY_SHARE);

    expect(withoutCompany([...outing(share, true), ...outing(20 - share, false)])).toBeUndefined();
  });

  it('should only leave out the photos of people from their part when it was small', () => {
    const others = [...outing(8, false, true), ...outing(1, true)];

    expect(withoutCompany([...others, ...outing(1, true, true)])).toEqual(others);
  });
});
