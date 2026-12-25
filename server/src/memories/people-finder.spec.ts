import { newPeopleFinder } from 'src/memories/people-finder.js';

describe('newPeopleFinder', () => {
  const repository = { getCloserTo: vi.fn().mockResolvedValue([{ id: 'a' }]) };

  it('should give the pictures that look more like people', async () => {
    const find = newPeopleFinder(repository, () => Promise.resolve('[1]'), vi.fn());

    await expect(find(['a', 'b'])).resolves.toEqual(new Set(['a']));
  });

  it('should take every picture to show people when machine learning fails', async () => {
    const onFailure = vi.fn();
    const find = newPeopleFinder(repository, () => Promise.reject(new Error('down')), onFailure);

    await expect(find(['a', 'b'])).resolves.toEqual(new Set(['a', 'b']));
    expect(onFailure).toHaveBeenCalledOnce();
  });

  it('should find nobody without a search model it knows', async () => {
    await expect(newPeopleFinder(repository, undefined, vi.fn())(['a'])).resolves.toEqual(new Set());
  });
});
