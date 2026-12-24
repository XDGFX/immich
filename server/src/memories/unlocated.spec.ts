import { withUnlocated } from 'src/memories/unlocated.js';
import { memoryPhoto, places } from 'test/factories/memory-photo.factory.js';

const there = (time: string) => memoryPhoto(time, places.porto);
const elsewhere = (time: string) => memoryPhoto(time, places.oslo);
const camera = (time: string) => memoryPhoto(time);

describe('camera photos without a location', () => {
  it.each([
    [
      'between two photos of the stay',
      [there('2019-06-03T09:00'), camera('2019-06-03T10:00'), there('2019-06-03T11:00')],
      1,
    ],
    [
      'on a day of their own within it',
      [there('2019-06-03T09:00'), camera('2019-06-04T10:00'), there('2019-06-05T09:00')],
      1,
    ],
    ['before it', [elsewhere('2019-06-02T09:00'), camera('2019-06-03T08:00'), there('2019-06-03T09:00')], 0],
    ['after it', [there('2019-06-03T09:00'), camera('2019-06-03T22:00'), elsewhere('2019-06-04T09:00')], 0],
    [
      'on a day out from it',
      [
        there('2019-06-03T09:00'),
        elsewhere('2019-06-03T10:00'),
        camera('2019-06-03T11:00'),
        elsewhere('2019-06-03T12:00'),
        there('2019-06-03T13:00'),
      ],
      0,
    ],
    [
      'saved from elsewhere',
      [there('2019-06-03T09:00'), memoryPhoto('2019-06-03T10:00', { isCamera: false }), there('2019-06-03T11:00')],
      0,
    ],
  ])('should judge those taken %s', (_, photos, count) => {
    const stay = photos.filter(({ city }) => city === 'Porto');

    const all = withUnlocated(stay, photos);

    expect(all.filter(({ city }) => city === 'Porto')).toEqual(stay);
    expect(all).toHaveLength(stay.length + count);
  });
});
