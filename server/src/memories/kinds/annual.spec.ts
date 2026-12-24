import { annual } from 'src/memories/kinds/annual.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import { memoryContext } from 'test/factories/memory-context.factory.js';
import { memoryPhoto, memoryPhotos } from 'test/factories/memory-photo.factory.js';

const cards = async (day: string, photos: MemoryPhoto[]) => {
  const context = memoryContext(day, photos);
  const passing = [];
  for (const candidate of await annual.generate(context)) {
    if (await annual.passes(candidate, context)) {
      passing.push(candidate);
    }
  }
  return passing;
};
const at = (...times: string[]) => times.map((time) => memoryPhoto(time));

describe('annual cards', () => {
  it('should show Christmas through the years', async () => {
    const photos = ['2018', '2020', '2021', '2024'].flatMap((year) => memoryPhotos(`${year}-12-25`, 3));

    expect(await cards('2025-12-24', photos)).toEqual([
      expect.objectContaining({
        key: 'annual:christmas',
        title: 'Christmas through the years',
        subtitle: '2018 to 2024',
        showDays: 3,
      }),
    ]);
    expect(await cards('2025-12-25', photos)).toEqual([]);
  });

  it('should need three earlier years', async () => {
    const photos = ['2023', '2024', '2025'].flatMap((year) => memoryPhotos(`${year}-12-25`, 9));

    expect(await cards('2025-12-24', photos)).toEqual([]);
    expect(await cards('2026-12-24', photos)).toHaveLength(1);
  });

  it('should not count a year that has only videos', async () => {
    const photos = ['2022', '2023'].flatMap((year) => memoryPhotos(`${year}-12-25`, 9));

    expect(await cards('2025-12-24', [...photos, ...memoryPhotos('2024-12-25', 9, { isVideo: true })])).toEqual([]);
  });

  it("should keep each New Year's Eve whole across midnight", async () => {
    const eves = at(
      '2022-12-31T21:00',
      '2023-01-01T00:05',
      '2023-12-31T21:00',
      '2024-01-01T01:30',
      '2025-01-01T00:01',
      '2025-01-01T04:59',
    );
    const others = at(
      '2022-12-31T11:00',
      '2024-01-01T05:00',
      '2025-01-01T13:00',
      '2025-12-31T23:00',
      '2026-01-01T00:10',
    );

    const [card] = await cards('2025-12-30', [...eves, ...others]);

    expect(card.title).toBe("New Year's Eve through the years");
    expect(card.subtitle).toBe('2022, 2023 and 2024');
    expect(card.showDays).toBe(3);
    expect(card.photos).toEqual(eves);
    expect(eves.map((photo) => card.pick!.groupBy!(photo))).toEqual(['2022', '2022', '2023', '2023', '2024', '2024']);
  });

  it('should take Halloween from the afternoon on', async () => {
    const halloweens = at(
      '2022-10-31T18:00',
      '2022-10-31T19:00',
      '2023-10-31T18:00',
      '2023-11-01T00:30',
      '2024-10-31T15:00',
      '2024-10-31T20:00',
    );

    const [card] = await cards('2025-10-29', [...halloweens, ...at('2024-10-31T09:00', '2023-11-01T12:00')]);

    expect(card.photos).toEqual(halloweens);
  });
});
