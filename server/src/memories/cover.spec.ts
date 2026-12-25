import { rgbaToThumbHash } from 'thumbhash';
import { chooseCover, readLook } from 'src/memories/cover.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import { memoryPhoto } from 'test/factories/memory-photo.factory.js';

type Colour = [red: number, green: number, blue: number];
const SIZE = 16;
/** a picture with one colour on the left and another on the right */
const thumbhash = (left: Colour, right = left) =>
  Buffer.from(
    rgbaToThumbHash(
      SIZE,
      SIZE,
      Array.from({ length: SIZE * SIZE }, (_, index) => [...(index % SIZE < SIZE / 2 ? left : right), 255]).flat(),
    ),
  );

const plain = readLook(thumbhash([128, 128, 128]));
const dim = readLook(thumbhash([50, 50, 50]));
const black = readLook(thumbhash([8, 8, 8]));
const white = readLook(thumbhash([250, 250, 250]));
const scenery = readLook(thumbhash([60, 140, 220], [190, 120, 40]));

/** the first photo is the oldest */
const winner = (...photos: Partial<MemoryPhoto>[]) => {
  const all = photos.map((overrides, index) => memoryPhoto(`2019-03-0${index + 1}T12:00`, overrides));
  return all.indexOf(chooseCover(all)!);
};
const alice = (faceArea: number) => ({ people: [{ id: 'alice', name: 'Alice', faceArea }] });

describe('readLook', () => {
  it('should tell how light a picture is', () => {
    expect(black!.brightness).toBeLessThan(0.05);
    expect(plain!.brightness).toBeCloseTo(0.5, 1);
    expect(white!.brightness).toBeGreaterThan(0.95);
  });

  it('should tell contrast from colour', () => {
    const grey = readLook(thumbhash([40, 40, 40], [220, 220, 220]))!;

    expect(plain).toMatchObject({ contrast: 0, colour: 0 });
    expect(grey.contrast).toBeGreaterThan(0.15);
    expect(grey.colour).toBe(0);
    expect(scenery!.colour).toBeGreaterThan(0.15);
  });

  it('should know nothing without a whole thumbhash', () => {
    expect(readLook(null)).toBeNull();
    expect(readLook(Buffer.alloc(0))).toBeNull();
  });
});

describe('chooseCover', () => {
  it('should pass over a nearly black or blown-out photo, even a favourite', () => {
    expect(winner({ look: black, isFavorite: true }, { look: plain })).toBe(1);
    expect(winner({ look: white }, { look: plain })).toBe(1);
  });

  it('should do so whatever else a kind prefers about it', () => {
    const dark = memoryPhoto('2019-03-01T12:00', { look: black, isFavorite: true, rating: 5, ...alice(0.3) });
    const clear = memoryPhoto('2019-03-02T12:00', { look: plain });

    expect(chooseCover([dark, clear], ({ id }) => (id === dark.id ? 5 : 0))).toBe(clear);
  });

  it('should keep a favourite that is only dim', () => {
    expect(winner({ look: plain }, { look: dim, isFavorite: true })).toBe(1);
  });

  it('should still find one when every photo is dark', () => {
    expect(winner({ look: black }, { look: dim })).toBe(1);
    expect(winner({ look: black }, { look: black })).toBe(0);
  });

  it('should prefer a favourite, then a high rating, then a face that is easy to see', () => {
    expect(winner({ look: plain, ...alice(0.2) }, { look: plain, rating: 5 }, { look: plain, isFavorite: true })).toBe(
      2,
    );
    expect(winner({ look: plain, ...alice(0.2) }, { look: plain, rating: 5 })).toBe(1);
    expect(winner({ look: scenery }, { look: plain, ...alice(0.01) }, { look: plain, ...alice(0.2) })).toBe(2);
  });

  it('should prefer contrast and colour to the oldest photo', () => {
    expect(winner({ look: plain }, { look: scenery }, { look: plain })).toBe(1);
  });

  it('should pass over a photo that is likely to be blurred', () => {
    expect(winner({ look: plain, exposureSeconds: 0.5 }, { look: plain, exposureSeconds: 0.01 })).toBe(1);
  });

  it('should never be a photo that may show someone hidden', () => {
    const doubtful = { look: plain, isFavorite: true, mayShowHidden: true };

    expect(winner(doubtful, { look: black })).toBe(1);
    expect(chooseCover([memoryPhoto('2019-03-04T12:00', doubtful)])).toBeUndefined();
  });

  it('should never be a video', () => {
    expect(chooseCover([memoryPhoto('2019-03-04T12:00', { isVideo: true, isFavorite: true })])).toBeUndefined();
  });
});
