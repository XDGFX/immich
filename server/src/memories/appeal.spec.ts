import { loadAppeal } from 'src/memories/appeal.js';

/** a wanted text lies along the first axis, an unwanted one along the second, the subject along the third, any other along the fourth */
const axes: [text: string, embedding: number[]][] = [
  ['a stunning view', [1, 0, 0, 0]],
  ['a blurry photo', [0, 1, 0, 0]],
  ['a boat', [0, 0, 1, 0]],
];
const embed = (text: string) => axes.find(([known]) => known === text)?.[1] ?? [0, 0, 0, 1];
const encode = (text: string) => Promise.resolve(JSON.stringify(embed(text)));
const plain = [0, 0, 0, 1];

describe('appeal', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('should score a photo by how it compares with wanted and unwanted texts', async () => {
    const appeal = await loadAppeal(encode, { onFailure: vi.fn() });
    const score = await appeal!.scorerFor();

    expect(score(embed('a stunning view'))).toBeGreaterThan(score(embed('a blurry photo')));
  });

  it('should prefer photos of the subject only when the card has one', async () => {
    const appeal = await loadAppeal(encode, { onFailure: vi.fn() });
    const [score, scoreBoats] = [await appeal!.scorerFor(), await appeal!.scorerFor(['a boat'])];

    expect(scoreBoats(embed('a boat'))).toBeGreaterThan(score(embed('a boat')));
    expect(scoreBoats(plain)).toBeLessThan(score(plain));
  });

  it('should judge the photo alone when the subject cannot be encoded', async () => {
    const onFailure = vi.fn();
    const appeal = await loadAppeal((text) => (text === 'a boat' ? Promise.reject(new Error('down')) : encode(text)), {
      onFailure,
    });
    const [score, scoreBoats] = [await appeal!.scorerFor(), await appeal!.scorerFor(['a boat'])];

    expect(scoreBoats(plain)).toBe(score(plain));
    expect(onFailure).toHaveBeenCalledOnce();
  });

  it.each([
    ['refuses', () => Promise.reject(new Error('down'))],
    ['never answers', () => new Promise<string>(() => {})],
  ])('should be undefined when machine learning %s', async (_, encode) => {
    vi.useFakeTimers();
    const onFailure = vi.fn();

    const loading = loadAppeal(encode, { onFailure });
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);

    expect(await loading).toBeUndefined();
    expect(onFailure).toHaveBeenCalledOnce();
  });
});
