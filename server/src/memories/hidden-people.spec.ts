import { addDays } from 'src/memories/days.js';
import {
  MIN_COMPANY_SHARE,
  MIN_HIDDEN_PHOTOS,
  MIN_REGULAR_DAYS,
  NEARBY_DAYS,
  newCompanyCheck,
  newNearbyCheck,
  withoutCompany,
} from 'src/memories/hidden-people.js';
import { daysFrom } from 'test/factories/memory-context.factory.js';
import { memoryPhotos } from 'test/factories/memory-photo.factory.js';

const seen = (takenAt: string, personGroupId = 'hidden') => ({
  assetId: takenAt,
  personGroupId,
  localDateTime: new Date(takenAt),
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
