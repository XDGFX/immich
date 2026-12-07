import { MASK_LIMITS, defaultBrush, newEdit, newMask, toEngineRequest, withLensChoice } from '@immich/edit-model';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';
import {
  FotufilmRenderRepository,
  RENDER_BODY_LIMIT_BYTES,
  RENDER_ERROR_CODES,
  RenderError,
} from 'src/repositories/fotufilm-render.repository.js';

// Immich fork: the render seam's HTTP side against a real HTTP server on this machine, as
// immich-render answers (engine/request/README.md): bodies, retries and the contract's error codes.

type Handler = (request: IncomingMessage, body: string, response: ServerResponse) => void;

const servers: { close: () => void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.close();
  }
  delete process.env.IMMICH_RENDER_URL;
  delete process.env.IMMICH_RENDER_ORIGINALS_MAP;
});

const listen = async (handle: Handler, port = 0) => {
  const server: Server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => handle(request, body, response));
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  servers.push({ close: () => server.close() });
  const address = server.address() as AddressInfo;
  process.env.IMMICH_RENDER_URL = `http://127.0.0.1:${address.port}`;
  return address.port;
};

/** A port nothing listens on, found by binding and releasing it. */
const freePort = async () => {
  const probe = createTcpServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
};

const png = (response: ServerResponse, body: Buffer) => {
  response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': body.length });
  response.end(body);
};
const failure = (response: ServerResponse, status: number, error: string, headers: Record<string, string> = {}) => {
  response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  response.end(JSON.stringify({ error, message: `${error} in this test` }));
};

const repository = () => {
  const render = new FotufilmRenderRepository();
  render.retry = { attempts: 5, waitMs: 20 };
  return render;
};

const edit = newEdit({ id: 'edit-1', name: 'n' });

const withProfile = () => {
  const profiled = newEdit({ id: 'edit-2', name: 'n' });
  profiled.parts.cameraProfile.name = 'Adobe Standard';
  return profiled;
};

// An invented lens profile, shaped as GET /original lists it.
const TELE = {
  name: 'Adobe (EXAMPLE 55-200mm F4-5.6 TELE)',
  file: 'EXAMPLE CAM (EXAMPLE 55-200mm F4-5.6 TELE) - RAW.lcp',
  digest: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  maker: 'Example',
  model: 'EXAMPLE 55-200mm F4-5.6 TELE',
};

/** An edit corrected with the Adobe profile, and with the original's own data should the profile go. */
const withLens = () => {
  const corrected = newEdit({ id: 'edit-3', name: 'n' });
  corrected.parts.lens = {
    ...withLensChoice(corrected.parts.lens, { builtIn: true, profile: { source: 'adobe', ...TELE } }),
    enabled: true,
  };
  return corrected;
};

/** GET /original's `lens` for an original with its own correction data and an empty profiles folder. */
const ownData = {
  make: 'Example',
  model: TELE.model,
  focalLength: 55,
  aperture: 4,
  distance: null,
  builtIn: { kind: 'rw2-distortion', chromaticAberration: false, vignetting: false },
  adobe: [],
  lensfun: [],
};

/**
A container answering GET /original with `profiles` (absent when undefined) and `lens`, and renders
with `render`.
*/
const container = (
  profiles: string[] | undefined,
  render: (request: Record<string, unknown>, response: ServerResponse) => void,
  lens?: unknown,
) => {
  const seen: { originals: number; requests: Record<string, unknown>[] } = { originals: 0, requests: [] };
  const ready = listen((request, body, response) => {
    if (request.url?.startsWith('/original')) {
      seen.originals++;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ width: 10, height: 10, asShotWhite: null, cameraProfiles: profiles, lens }));
      return;
    }
    const { request: engineRequest } = JSON.parse(body) as { request: Record<string, unknown> };
    seen.requests.push(engineRequest);
    render(engineRequest, response);
  });
  return { seen, ready };
};

/** An edit with as many brush points as the engine takes, their coordinates at a double's full length. */
const atMaskLimits = () => {
  const limited = newEdit({ id: 'edit-4', name: 'n' });
  const perMask = MASK_LIMITS.strokes;
  const perStroke = MASK_LIMITS.totalPoints / MASK_LIMITS.totalStrokes;
  let seed = 1;
  const coordinate = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647 / 3;
  };
  limited.parts.masks = Array.from({ length: MASK_LIMITS.totalStrokes / perMask }, (_, index) => ({
    ...newMask({ id: `mask-${index}`, name: `Mask ${index}` }),
    adj: { exposure: 1 },
    comps: [
      {
        id: `comp-${index}`,
        op: 'add' as const,
        invert: false,
        kind: 'brush' as const,
        strokes: Array.from({ length: perMask }, () => ({
          ...defaultBrush(),
          erase: false,
          pts: Array.from({ length: perStroke }, () => ({ x: coordinate(), y: coordinate() })),
        })),
      },
    ],
  }));
  return limited;
};

describe(FotufilmRenderRepository.name, () => {
  it("sends the original's path as immich-render mounts it and the edit model's engine request", async () => {
    const received: unknown[] = [];
    await listen((request, body, response) => {
      received.push({
        method: request.method,
        url: request.url,
        type: request.headers['content-type'],
        body: JSON.parse(body),
      });
      png(response, Buffer.from('png'));
    });
    process.env.IMMICH_RENDER_ORIGINALS_MAP = '/mnt/library=/photos';

    await repository().render({ originalPath: '/mnt/library/2024/P1000001.RW2', edit });

    expect(received).toEqual([
      {
        method: 'POST',
        url: '/render',
        type: 'application/json',
        body: { original: '/photos/2024/P1000001.RW2', request: toEngineRequest(edit) },
      },
    ]);
  });

  it('returns a multi-megabyte PNG byte for byte', async () => {
    const image = randomBytes(8 * 1024 * 1024);
    await listen((_, __, response) => png(response, image));

    const rendered = await repository().render({ originalPath: '/photos/a.jpg', edit });

    expect(rendered.image.equals(image)).toBe(true);
  });

  it('waits for an engine that is still starting', async () => {
    let calls = 0;
    await listen((_, __, response) =>
      ++calls < 3 ? failure(response, 503, 'starting') : png(response, Buffer.from('ok')),
    );

    await expect(repository().render({ originalPath: '/photos/a.jpg', edit })).resolves.toEqual({
      image: Buffer.from('ok'),
      profileFallback: null,
    });
    expect(calls).toBe(3);
  });

  it('retries a connection the container reset mid-render, as when it is killed for memory', async () => {
    let calls = 0;
    await listen((request, _, response) => {
      if (++calls === 1) {
        request.socket.destroy();
        return;
      }
      png(response, Buffer.from('ok'));
    });

    await expect(repository().render({ originalPath: '/photos/a.jpg', edit })).resolves.toEqual({
      image: Buffer.from('ok'),
      profileFallback: null,
    });
    expect(calls).toBe(2);
  });

  it('retries a refused connection while the container restarts', async () => {
    const port = await freePort();
    process.env.IMMICH_RENDER_URL = `http://127.0.0.1:${port}`;
    const render = repository().render({ originalPath: '/photos/a.jpg', edit });
    setTimeout(() => void listen((_, __, response) => png(response, Buffer.from('ok')), port), 50);

    await expect(render).resolves.toEqual({ image: Buffer.from('ok'), profileFallback: null });
  });

  it('waits as long as Retry-After asks when the container is busy, then asks again', async () => {
    const arrivals: number[] = [];
    await listen((_, __, response) => {
      arrivals.push(Date.now());
      if (arrivals.length === 1) {
        failure(response, 503, 'busy', { 'Retry-After': '1' });
        return;
      }
      png(response, Buffer.from('ok'));
    });
    const render = repository();
    // A budget of 2.5 s, which a Retry-After of 1 s fits in.
    render.retry = { attempts: 5, waitMs: 500 };

    await expect(render.render({ originalPath: '/photos/a.jpg', edit })).resolves.toEqual({
      image: Buffer.from('ok'),
      profileFallback: null,
    });
    expect(arrivals).toHaveLength(2);
    expect(arrivals[1] - arrivals[0]).toBeGreaterThanOrEqual(1000);
  });

  it('gives up on a busy container at once when Retry-After is beyond what is left of the retry budget', async () => {
    let calls = 0;
    await listen((_, __, response) => {
      calls++;
      failure(response, 503, 'busy', { 'Retry-After': '30' });
    });
    const started = Date.now();

    await expect(repository().render({ originalPath: '/photos/a.jpg', edit })).rejects.toMatchObject({
      code: 'busy',
      status: 503,
      retryable: true,
    });
    expect(calls).toBe(1);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('gives up once the retry budget is spent, with a typed error', async () => {
    const port = await freePort();
    process.env.IMMICH_RENDER_URL = `http://127.0.0.1:${port}`;
    await expect(repository().render({ originalPath: '/photos/a.jpg', edit })).rejects.toMatchObject({
      code: 'unreachable',
      retryable: true,
    });

    await listen((_, __, response) => failure(response, 503, 'starting'));
    await expect(repository().render({ originalPath: '/photos/a.jpg', edit })).rejects.toMatchObject({
      code: 'starting',
    });
  });

  it.each([
    [400, 'invalid-body'],
    [400, 'invalid-request'],
    [400, 'unsupported-process-version'],
    [403, 'outside-originals'],
    [404, 'original-not-found'],
    [422, 'undecodable-original'],
    [500, 'render-failed'],
    [413, 'body-too-large'],
    [422, 'original-too-large'],
  ])('maps %i %s to a typed error without retrying', async (status, code) => {
    let calls = 0;
    await listen((_, __, response) => {
      calls++;
      failure(response, status, code);
    });

    const error = await repository()
      .render({ originalPath: '/photos/a.jpg', edit })
      .catch((error_: unknown) => error_);

    expect(error).toBeInstanceOf(RenderError);
    expect(error).toMatchObject({ code, status, retryable: false });
    expect(RENDER_ERROR_CODES).toContain(code);
    expect(calls).toBe(1);
  });

  it('reports a response that is neither a PNG nor a contract error as unexpected', async () => {
    await listen((_, __, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end('<html>a proxy</html>');
    });

    await expect(repository().render({ originalPath: '/photos/a.jpg', edit })).rejects.toMatchObject({
      code: 'unexpected-response',
    });
  });

  describe('an edit at the masks limits', () => {
    it('reaches immich-render whole, within what it and the API take', async () => {
      const received: { bytes: number; points: number }[] = [];
      await listen((_, body, response) => {
        const { request } = JSON.parse(body) as {
          request: { masks: { comps: { strokes: { pts: unknown[] }[] }[] }[] };
        };
        const strokes = request.masks.flatMap((mask) => mask.comps).flatMap((comp) => comp.strokes);
        received.push({
          bytes: Buffer.byteLength(body),
          points: strokes.reduce((count, stroke) => count + stroke.pts.length, 0),
        });
        png(response, Buffer.from('png'));
      });
      const limited = atMaskLimits();

      await repository().render({ originalPath: '/photos/a.NEF', edit: limited });

      expect(received).toEqual([{ bytes: expect.any(Number), points: MASK_LIMITS.totalPoints }]);
      // Megabytes, so the limits are what lets it through, and under them with room for the rest of an edit.
      expect(received[0].bytes).toBeGreaterThan(RENDER_BODY_LIMIT_BYTES / 4);
      expect(received[0].bytes).toBeLessThan(RENDER_BODY_LIMIT_BYTES * 0.75);
      // The editor's save sends the edit itself to the API, which takes as much.
      expect(Buffer.byteLength(JSON.stringify({ edit: limited }))).toBeLessThan(RENDER_BODY_LIMIT_BYTES * 0.75);
    });
  });

  describe('lens corrections', () => {
    type Lens = { builtIn: boolean; profile: { file: string } | null } | undefined;
    /** What each render asked of the lens: its profile's file, the original's own data, or nothing. */
    const lenses = (requests: Record<string, unknown>[]) =>
      requests.map(({ lens }) => (lens as Lens)?.profile?.file ?? ((lens as Lens)?.builtIn ? 'built-in' : 'none'));

    it("renders with the original's own data when its lens profile has gone, and says so", async () => {
      const { seen, ready } = container(
        undefined,
        (request, response) =>
          (request.lens as Lens)?.profile
            ? failure(response, 422, 'lens-unavailable')
            : png(response, Buffer.from('own data')),
        ownData,
      );
      await ready;

      const result = await repository().render({ originalPath: '/photos/a.RW2', edit: withLens() });

      expect(lenses(seen.requests)).toEqual([TELE.file, 'built-in']);
      expect(result).toEqual({
        image: Buffer.from('own data'),
        profileFallback: null,
        lensFallback: {
          profile: TELE.name,
          used: 'built-in',
          usedName: null,
          code: 'lens-unavailable',
          reason: 'lens-unavailable in this test',
        },
      });
    });

    it('renders uncorrected rather than fail when immich-render refuses every correction', async () => {
      // No `lens` in GET /original: a container that cannot say what the original has.
      const { seen, ready } = container(undefined, (request, response) =>
        request.lens ? failure(response, 422, 'lens-unavailable') : png(response, Buffer.from('uncorrected')),
      );
      await ready;

      const result = await repository().render({ originalPath: '/photos/a.RW2', edit: withLens() });

      expect(lenses(seen.requests)).toEqual([TELE.file, 'built-in', 'none']);
      expect(result).toMatchObject({
        image: Buffer.from('uncorrected'),
        lensFallback: { profile: TELE.name, used: 'none', usedName: null, code: 'lens-unavailable' },
      });
    });

    it('renders uncorrected when a saved edit asks for built-in correction the original lacks, and says so', async () => {
      // A RW2 whose distortion tag switches no correction on: GET /original says it has no built-in data.
      const builtInOnly = newEdit({ id: 'edit-5', name: 'n' });
      builtInOnly.parts.lens = withLensChoice(builtInOnly.parts.lens, { builtIn: true, profile: null });
      const { seen, ready } = container(
        undefined,
        (request, response) =>
          (request.lens as Lens)?.builtIn
            ? failure(response, 422, 'lens-unavailable')
            : png(response, Buffer.from('uncorrected')),
        { ...ownData, builtIn: { kind: null, chromaticAberration: false, vignetting: false } },
      );
      await ready;

      const result = await repository().render({ originalPath: '/photos/a.RW2', edit: builtInOnly });

      expect(lenses(seen.requests)).toEqual(['built-in', 'none']);
      expect(result).toMatchObject({
        image: Buffer.from('uncorrected'),
        lensFallback: { profile: null, used: 'none', usedName: null, code: 'lens-unavailable' },
      });
    });

    it('falls back for the camera profile and the lens in one render', async () => {
      const both = withLens();
      both.parts.cameraProfile.name = 'Adobe Standard';
      const { seen, ready } = container(
        ['Adobe Standard'],
        (request, response) => {
          if (request.cameraProfile) {
            return failure(response, 422, 'profile-unavailable');
          }
          return (request.lens as Lens)?.profile
            ? failure(response, 422, 'lens-unavailable')
            : png(response, Buffer.from('both'));
        },
        ownData,
      );
      await ready;

      const result = await repository().render({ originalPath: '/photos/a.RW2', edit: both });

      expect(seen.requests.at(-1)).not.toHaveProperty('cameraProfile');
      expect(lenses(seen.requests)).toEqual([TELE.file, TELE.file, 'built-in']);
      expect(result).toMatchObject({
        image: Buffer.from('both'),
        profileFallback: { profile: 'Adobe Standard', code: 'profile-unavailable' },
        lensFallback: { profile: TELE.name, used: 'built-in' },
      });
    });
  });

  describe('camera profiles', () => {
    it('renders Camera default when immich-render cannot serve the profile it listed, and says so', async () => {
      const { seen, ready } = container(['Adobe Standard'], (request, response) =>
        request.cameraProfile ? failure(response, 422, 'profile-unavailable') : png(response, Buffer.from('default')),
      );
      await ready;

      const result = await repository().render({ originalPath: '/photos/a.NEF', edit: withProfile() });

      expect(seen.requests.map((request) => request.cameraProfile)).toEqual(['Adobe Standard', undefined]);
      expect(result).toEqual({
        image: Buffer.from('default'),
        profileFallback: {
          profile: 'Adobe Standard',
          code: 'profile-unavailable',
          reason: 'profile-unavailable in this test',
        },
      });
    });

    it.each([
      ['lists no profiles', []],
      ['does not know about profiles (no cameraProfiles at all)', undefined],
    ])('never sends the profile to a container that %s, and records Camera default', async (_, profiles) => {
      // Such a container refuses a field it does not know, as the contract says.
      const { seen, ready } = container(profiles, (request, response) =>
        'cameraProfile' in request ? failure(response, 400, 'invalid-request') : png(response, Buffer.from('default')),
      );
      await ready;

      const result = await repository().render({ originalPath: '/photos/a.NEF', edit: withProfile() });

      expect(seen.requests).toHaveLength(1);
      expect(seen.requests[0]).not.toHaveProperty('cameraProfile');
      expect(result).toMatchObject({
        image: Buffer.from('default'),
        profileFallback: { profile: 'Adobe Standard', code: 'profile-unavailable' },
      });
    });

    it('never asks about profiles for an edit on Camera default', async () => {
      const { seen, ready } = container(['Adobe Standard'], (_, response) => png(response, Buffer.from('default')));
      await ready;

      await repository().render({ originalPath: '/photos/a.NEF', edit });

      expect(seen.originals).toBe(0);
    });

    it('never falls back for any other error', async () => {
      const { seen, ready } = container(['Adobe Standard'], (_, response) => failure(response, 500, 'render-failed'));
      await ready;

      await expect(repository().render({ originalPath: '/photos/a.NEF', edit: withProfile() })).rejects.toMatchObject({
        code: 'render-failed',
      });
      expect(seen.requests).toHaveLength(1);
    });

    it("reads an original's as-shot white and available profiles, with the path as immich-render mounts it", async () => {
      const urls: string[] = [];
      await listen((request, _, response) => {
        urls.push(request.url!);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(
          JSON.stringify({
            width: 6000,
            height: 4000,
            asShotWhite: { x: 0.35, y: 0.36 },
            cameraModel: 'Camera Model One',
            cameraProfiles: ['Adobe Standard'],
            orientation: 6,
          }),
        );
      });
      process.env.IMMICH_RENDER_ORIGINALS_MAP = '/mnt/library=/photos';

      await expect(repository().original('/mnt/library/a b.NEF')).resolves.toEqual({
        width: 6000,
        height: 4000,
        asShotWhite: { x: 0.35, y: 0.36 },
        cameraModel: 'Camera Model One',
        cameraProfiles: ['Adobe Standard'],
        lens: null,
        orientation: 6,
      });
      expect(urls).toEqual(['/original?path=%2Fphotos%2Fa%20b.NEF']);
    });

    it('reads no profiles and no orientation from a container that does not report them yet', async () => {
      await listen((_, __, response) => {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ width: 10, height: 10, asShotWhite: null }));
      });

      await expect(repository().original('/photos/a.jpg')).resolves.toMatchObject({
        cameraProfiles: [],
        orientation: null,
      });
    });

    it('passes a profile through as bytes, and a missing one as profile-unavailable', async () => {
      const blob = randomBytes(4096);
      await listen((request, _, response) => {
        const url = new URL(request.url!, 'http://x');
        if (url.pathname === '/profile' && url.searchParams.get('name') === 'Adobe Standard') {
          response.writeHead(200, { 'Content-Type': 'application/octet-stream' });
          response.end(blob);
        } else {
          failure(response, 404, 'profile-unavailable');
        }
      });

      await expect(repository().profile('/photos/a.NEF', 'Adobe Standard')).resolves.toEqual(blob);
      await expect(repository().profile('/photos/a.NEF', 'Adobe Color')).rejects.toMatchObject({
        code: 'profile-unavailable',
        status: 404,
      });
    });
  });
});
