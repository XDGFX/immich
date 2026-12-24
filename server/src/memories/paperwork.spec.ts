import { PAPERWORK_MARGIN, loadPaperworkCheck } from 'src/memories/paperwork.js';

/** a text about paper lies along the first axis, any other along the second */
const encode = (text: string) => Promise.resolve(text.includes('printed text') ? '[1,0,0]' : '[0,1,0]');

const looking = (paper: number, picture: number) => [paper, picture, Math.sqrt(1 - paper ** 2 - picture ** 2)];

describe('paperwork check', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('should go by how much closer a photo is to paper than to a picture', async () => {
    const isPaperwork = await loadPaperworkCheck(encode, { onFailure: vi.fn() });

    expect(isPaperwork(looking(0.1 + PAPERWORK_MARGIN * 1.1, 0.1))).toBe(true);
    expect(isPaperwork(looking(0.1 + PAPERWORK_MARGIN * 0.9, 0.1))).toBe(false);
    expect(isPaperwork(looking(0.1, 0.2))).toBe(false);
  });

  it.each([
    ['refuses', () => Promise.reject(new Error('down'))],
    ['never answers', () => new Promise<string>(() => {})],
  ])('should call nothing paperwork when machine learning %s', async (_, encode) => {
    vi.useFakeTimers();
    const onFailure = vi.fn();

    const loading = loadPaperworkCheck(encode, { onFailure });
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    const isPaperwork = await loading;

    expect(isPaperwork([1, 0, 0])).toBe(false);
    expect(onFailure).toHaveBeenCalledOnce();
  });
});
