import { backHere } from 'src/memories/kinds/back-here.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import { memoryContext, memoryDay } from 'test/factories/memory-context.factory.js';
import { livingAt, memoryPhoto, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

const today = '2025-06-10';
const home = livingAt(places.oslo, '2018-01-01', '2025-06-01');

const cards = (photos: MemoryPhoto[]) => backHere.generate(memoryContext(today, photos));
const ids = (photos: MemoryPhoto[]) => photos.map(({ id }) => id);

const withFavourites = (count: number) => [
  ...home,
  ...memoryPhotos('2019-08-03', 4, places.porto),
  ...memoryPhotos('2022-04-01', count, { ...places.porto, isFavorite: true }, { minutes: 2 }),
  memoryPhoto(`${today}T08:00`, places.porto),
];

describe('back here', () => {
  it('should show the earlier visit on a return', async () => {
    const earlier = [...memoryPhotos('2019-08-03', 4, places.porto), ...memoryPhotos('2019-08-05', 4, places.porto)];

    const result = await cards([...home, ...earlier, memoryPhoto(`${today}T08:00`, places.porto)]);

    expect(result).toEqual([
      expect.objectContaining({
        key: 'back_here:2019-08-03',
        title: 'Back in Porto',
        subtitle: 'August 2019',
        covers: [{ from: '2019-08-03', to: '2019-08-05' }],
        memoryAt: memoryDay('2019-08-03').toJSDate(),
      }),
    ]);
    expect(ids(result[0].photos)).toEqual(ids(earlier));
  });

  it('should already be on show where the day is behind UTC', async () => {
    const photos = [
      ...home,
      ...memoryPhotos('2019-08-03', 4, places.porto),
      memoryPhoto('2025-06-09T20:00', places.porto),
    ];

    expect(await cards(photos)).toEqual([expect.objectContaining({ showFrom: memoryDay('2025-06-09'), showDays: 4 })]);
  });

  describe('a return', () => {
    const earlier = memoryPhotos('2019-08-03', 4, places.porto);

    it.each([
      ['three days ago', '2025-06-07', 1],
      ['four days ago', '2025-06-06', 0],
      ['tomorrow, in a zone ahead of UTC', '2025-06-11', 1],
      ['in the future, from a camera with a wrong clock', '2025-06-12', 0],
    ])('should go by the day a photo was taken: %s', async (_, day, count) => {
      const photo = memoryPhoto(`${day}T12:00`, places.porto);

      expect(await cards([...home, ...earlier, photo])).toHaveLength(count);
    });

    it('should not be seen in old photos alone, such as a late upload', async () => {
      const backlog = [...memoryPhotos('2019-08-03', 4, places.porto), ...memoryPhotos('2022-08-03', 4, places.porto)];

      expect(await cards([...home, ...backlog])).toEqual([]);
    });

    it.each([
      ['a year', '2024-06-10', 1],
      ['a day less than a year', '2024-06-11', 0],
    ])('should come after %s', async (_, last, count) => {
      const photos = [...home, ...earlier, ...memoryPhotos(last, 4, places.porto)];

      expect(await cards([...photos, memoryPhoto(`${today}T08:00`, places.porto)])).toHaveLength(count);
    });

    it('should count the year to the first day of this visit', async () => {
      const photos = [
        ...home,
        ...memoryPhotos('2024-06-08', 4, places.porto),
        memoryPhoto('2025-06-07T08:00', places.porto),
        memoryPhoto(`${today}T08:00`, places.porto),
      ];

      expect(await cards(photos)).toEqual([]);
    });

    it('should not be seen somewhere never visited before', async () => {
      const photos = [...home, ...earlier, memoryPhoto(`${today}T08:00`, places.madrid)];

      expect(await cards(photos)).toEqual([]);
    });
  });

  describe('home', () => {
    it('should not be somewhere to return to', async () => {
      const photos = [...livingAt(places.oslo, '2018-01-01', '2023-12-31'), memoryPhoto(`${today}T08:00`, places.oslo)];

      expect(await cards(photos)).toEqual([]);
    });

    describe('after a move to somewhere visited years before', () => {
      const moved = [
        ...livingAt(places.oslo, '2018-01-01', '2025-05-10'),
        ...memoryPhotos('2019-08-03', 4, places.bergen),
        ...memoryPhotos('2019-08-04', 4, places.voss),
      ];

      it.each(['2025-05-26', '2025-06-10', '2025-07-15'])('should not be taken for a return on %s', async (day) => {
        const settled = livingAt(places.bergen, '2025-05-12', day);
        const context = memoryContext(day, [...moved, ...settled]);

        expect(context.library.familiarPlaces.isAway(settled.at(-1)!)).toBe(true);
        expect(await backHere.generate(context)).toEqual([]);
      });

      it('should not be taken for a return when every day has photos', async () => {
        const settled = Array.from({ length: 20 }, (_, index) =>
          memoryPhoto(memoryDay('2025-05-22').plus({ days: index, hours: 12 }).toISO(), places.bergen),
        );

        expect(await cards([...moved, ...settled])).toEqual([]);
      });

      it('should not make a return of a day out nearby', async () => {
        const settled = livingAt(places.bergen, '2025-05-12', '2025-06-09');

        expect(await cards([...moved, ...settled, memoryPhoto(`${today}T12:00`, places.voss)])).toEqual([]);
      });
    });
  });

  describe('a former home', () => {
    const everyDay = (from: string, days: number, place: Partial<MemoryPhoto>) =>
      Array.from({ length: days }, (_, index) =>
        memoryPhoto(memoryDay(from).plus({ days: index, hours: 12 }).toISO(), place),
      );
    const since = livingAt(places.oslo, '2017-07-01', '2025-06-01');
    const back = memoryPhoto(`${today}T08:00`, places.porto);

    it.each([
      ['every day', everyDay('2016-01-01', 547, places.porto), '2017-06-03', '2017-06-30'],
      ['every week', livingAt(places.porto, '2016-01-02', '2017-06-30'), '2017-06-03', '2017-06-24'],
    ])('should show only the last four weeks before they left, with photos %s', async (_, lived, from, to) => {
      const [card, ...others] = await cards([...lived, ...since, back]);

      expect(others).toEqual([]);
      expect(card).toEqual(
        expect.objectContaining({
          key: `back_here:${from}`,
          title: 'Back in Porto',
          subtitle: 'Before you left, June 2017',
          covers: [{ from, to }],
        }),
      );
      expect(ids(card.photos)).toEqual(ids(lived.filter(({ day }) => day >= from)));
    });

    it.each([
      ['soon after the move', '2017-10-05', '5 October 2017'],
      ['years after the move', '2021-10-05', '5 October 2021'],
    ])('should show a later visit instead, %s', async (_, day, subtitle) => {
      const lived = everyDay('2016-01-01', 547, places.porto);

      expect(await cards([...lived, ...since, ...memoryPhotos(day, 4, places.porto), back])).toEqual([
        expect.objectContaining({ key: `back_here:${day}`, title: 'Back in Porto', subtitle }),
      ]);
    });

    it('should pass over a later visit with too little to show', async () => {
      const lived = everyDay('2016-01-01', 547, places.porto);

      expect(await cards([...lived, ...since, ...memoryPhotos('2021-10-05', 3, places.porto), back])).toEqual([
        expect.objectContaining({ subtitle: 'Before you left, June 2017' }),
      ]);
    });

    it('should not go back to an earlier time there when the last weeks have too little to show', async () => {
      const lived = [
        ...memoryPhotos('2012-05-01', 8, places.porto),
        ...everyDay('2016-01-01', 514, places.porto),
        memoryPhoto('2017-06-25T12:00', places.porto),
      ];

      expect(await cards([...lived, ...since, back])).toEqual([]);
    });

    it('should keep a holiday of over four weeks whole', async () => {
      const holiday = everyDay('2019-06-03', 40, places.porto);

      const [card] = await cards([...home, ...holiday, back]);

      expect(card.subtitle).toBe('June to July 2019');
      expect(ids(card.photos)).toEqual(ids(holiday));
    });

    it('should still count as home with nowhere regular since', async () => {
      const lived = everyDay('2016-01-01', 547, places.porto);

      expect(await cards([...lived, ...memoryPhotos('2021-10-05', 4, places.madrid), back])).toEqual([]);
    });

    it('should not be a return for someone who lives between two places', async () => {
      const always = livingAt(places.oslo, '2018-01-01', '2025-06-01');
      const stays = ['2022-01-05', '2022-09-05', '2023-05-05', '2024-01-05', '2024-09-05'].flatMap((from) =>
        everyDay(from, 60, places.porto),
      );
      const context = memoryContext(today, [...always, ...stays, back]);

      expect(context.library.familiarPlaces.isAway(back)).toBe(true);
      expect(await backHere.generate(context)).toEqual([]);

      const often = memoryContext(today, [...always, ...livingAt(places.porto, '2018-01-03', '2025-06-01'), back]);
      expect(await backHere.generate(often)).toEqual([]);
    });

    it('should stop a week after moving back for good', async () => {
      const lived = everyDay('2016-01-01', 547, places.porto);
      const on = async (day: string, days: number) => {
        const settled = everyDay('2025-06-10', days, places.porto);
        const context = memoryContext(day, [...lived, ...since, ...settled]);
        return {
          away: context.library.familiarPlaces.isAway(settled.at(-1)!),
          cards: await backHere.generate(context),
        };
      };

      const arrived = await on('2025-06-17', 8);
      const nextDay = await on('2025-06-18', 9);
      const nextMonth = await on('2025-07-20', 41);

      expect(arrived.cards).toHaveLength(1);
      expect(nextDay).toEqual({ away: true, cards: [] });
      expect(nextMonth).toEqual({ away: true, cards: [] });
    });
  });

  describe('several earlier visits', () => {
    it('should show the latest', async () => {
      const photos = [
        ...home,
        ...memoryPhotos('2019-08-03', 12, places.porto),
        ...memoryPhotos('2022-04-01', 4, places.porto),
        memoryPhoto(`${today}T08:00`, places.porto),
      ];

      expect(await cards(photos)).toEqual([expect.objectContaining({ key: 'back_here:2022-04-01' })]);
    });

    it('should pass over a latest visit with too little to show', async () => {
      const photos = [
        ...home,
        ...memoryPhotos('2019-08-03', 4, places.porto),
        ...memoryPhotos('2022-04-01', 3, places.porto),
        memoryPhoto(`${today}T08:00`, places.porto),
      ];

      expect(await cards(photos)).toEqual([expect.objectContaining({ key: 'back_here:2019-08-03' })]);
    });

    it('should make no card when none has enough to show', async () => {
      const photos = [
        ...home,
        ...memoryPhotos('2019-08-03', 3, places.porto),
        memoryPhoto(`${today}T08:00`, places.porto),
      ];

      expect(await cards(photos)).toEqual([]);
    });

    it('should accept one busy moment with a favourite, if it can fill a card', async () => {
      expect(await cards(withFavourites(4))).toEqual([expect.objectContaining({ key: 'back_here:2022-04-01' })]);
      expect(await cards(withFavourites(3))).toEqual([expect.objectContaining({ key: 'back_here:2019-08-03' })]);
    });
  });

  it('should add camera photos without a location from days spent only there', async () => {
    const there = [...memoryPhotos('2019-08-03', 4, places.porto), ...memoryPhotos('2019-08-04', 4, places.porto)];
    const camera = memoryPhoto('2019-08-03T18:00');
    const saved = memoryPhoto('2019-08-03T18:30', { isCamera: false });
    const travelling = [memoryPhoto('2019-08-04T18:00', places.madrid), memoryPhoto('2019-08-04T18:30')];

    const [card] = await cards([
      ...home,
      ...there,
      camera,
      saved,
      ...travelling,
      memoryPhoto(`${today}T08:00`, places.porto),
    ]);

    expect(ids(card.photos).toSorted()).toEqual(ids([...there, camera]).toSorted());
  });
});
