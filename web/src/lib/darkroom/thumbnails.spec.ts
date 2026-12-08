import { THUMBNAIL_EDGE, Thumbnails } from '#lib/darkroom/thumbnails.ts';
import type { EngineRender } from '#lib/engine/engine.ts';
import { newEdit, type EngineRequest } from '@immich/edit-model';

type Call = { image: unknown; request: EngineRequest; maxEdge?: number };

/** An engine whose renders finish only when the test lets them. */
const engine = () => {
  const calls: Call[] = [];
  const pending: (() => void)[] = [];
  const opened: string[] = [];
  const sessions: { photo: string; disposed: boolean }[] = [];
  return {
    calls,
    opened,
    sessions,
    finishNext: () => pending.shift()?.(),
    engine: {
      openOriginal: (file: File) => {
        opened.push(file.name);
        return Promise.resolve({ file: file.name });
      },
      createSession: () => {
        const session = { photo: opened.at(-1) ?? '', disposed: false };
        sessions.push(session);
        return session;
      },
      disposeSession: (session: unknown) => {
        (session as { disposed: boolean }).disposed = true;
        return Promise.resolve();
      },
      render: (_session: unknown, image: unknown, request: EngineRequest, options?: { maxEdge?: number }) => {
        calls.push({ image, request, maxEdge: options?.maxEdge });
        return new Promise<EngineRender>((resolve) => {
          pending.push(() => resolve({ stock: request.film.stock } as unknown as EngineRender));
        });
      },
    },
  };
};

const setup = (options: { limit?: number; failEngine?: boolean } = {}) => {
  const fake = engine();
  let engineLoads = 0;
  const thumbnails = new Thumbnails({
    engine: () => {
      engineLoads += 1;
      return options.failEngine ? Promise.reject(new Error('no engine')) : Promise.resolve(fake.engine);
    },
    file: (assetId) => Promise.resolve(new File([], assetId)),
    toUrl: (render) => `url:${(render as unknown as { stock: string }).stock}`,
    limit: options.limit,
  });
  return { ...fake, thumbnails, engineLoads: () => engineLoads };
};

const withStock = (stock: string) => {
  const edit = newEdit({ id: 'e', name: '' });
  edit.parts.film.stock = stock;
  return edit;
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('Thumbnails', () => {
  it("ends the last photo's session once its thumbnails are done, when another photo's are asked for", async () => {
    const { thumbnails, sessions, finishNext } = setup();
    void thumbnails.get('a', withStock('portra400'));
    await settle();
    void thumbnails.get('b', withStock('portra400'));
    await settle();
    expect(sessions.map(({ photo, disposed }) => [photo, disposed])).toEqual([['a', false]]);

    finishNext();
    await settle();
    finishNext();
    await settle();
    expect(sessions.map(({ photo, disposed }) => [photo, disposed])).toEqual([
      ['a', true],
      ['b', false],
    ]);
  });

  it('renders one at a time, at the thumbnail size, without the camera profile', async () => {
    const { thumbnails, calls, finishNext } = setup();
    const edit = withStock('a');
    edit.parts.cameraProfile.name = 'Adobe Standard';
    const first = thumbnails.get('photo', edit);
    const second = thumbnails.get('photo', withStock('b'));
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0].maxEdge).toBe(THUMBNAIL_EDGE);
    expect(calls[0].request.cameraProfile).toBeUndefined();
    finishNext();
    await expect(first).resolves.toBe('url:a');
    await settle();
    expect(calls).toHaveLength(2);
    finishNext();
    await expect(second).resolves.toBe('url:b');
  });

  it('renders an edit once per photo, and again for another photo', async () => {
    const { thumbnails, calls, opened, finishNext } = setup();
    const first = thumbnails.get('photo', withStock('a'));
    expect(thumbnails.get('photo', withStock('a'))).toBe(first);
    await settle();
    finishNext();
    await first;
    const other = thumbnails.get('other', withStock('a'));
    await settle();
    finishNext();
    await other;
    expect(calls).toHaveLength(2);
    expect(opened).toEqual(['photo', 'other']);
  });

  it('skips a thumbnail no longer wanted when its turn comes, and renders it when asked again', async () => {
    const { thumbnails, calls, finishNext } = setup();
    const first = thumbnails.get('photo', withStock('a'));
    const controller = new AbortController();
    const dropped = thumbnails.get('photo', withStock('b'), controller.signal);
    controller.abort();
    await settle();
    finishNext();
    await first;
    await expect(dropped).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls.map((call) => call.request.film.stock)).toEqual(['a']);
    const again = thumbnails.get('photo', withStock('b'));
    await settle();
    finishNext();
    await expect(again).resolves.toBe('url:b');
  });

  it('rejects every thumbnail without an engine, loading it only once', async () => {
    const { thumbnails, engineLoads } = setup({ failEngine: true });
    await expect(thumbnails.get('photo', withStock('a'))).rejects.toThrow('no engine');
    await expect(thumbnails.get('photo', withStock('b'))).rejects.toThrow('no engine');
    expect(engineLoads()).toBe(1);
  });

  it('drops the oldest thumbnails beyond its limit', async () => {
    const { thumbnails, calls, finishNext } = setup({ limit: 1 });
    const first = thumbnails.get('photo', withStock('a'));
    await settle();
    finishNext();
    await first;
    const second = thumbnails.get('photo', withStock('b'));
    await settle();
    finishNext();
    await second;
    const again = thumbnails.get('photo', withStock('a'));
    await settle();
    finishNext();
    await again;
    expect(calls).toHaveLength(3);
  });
});
