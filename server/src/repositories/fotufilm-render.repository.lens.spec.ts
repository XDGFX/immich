import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FotufilmRenderRepository } from 'src/repositories/fotufilm-render.repository.js';

// Immich fork: the render seam's lens side against a real HTTP server on this machine, as
// immich-render answers (engine/request/README.md, "What the hosts report and serve for geometry").

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.close();
  }
  delete process.env.IMMICH_RENDER_URL;
  delete process.env.IMMICH_RENDER_ORIGINALS_MAP;
});

const listen = async (handle: (request: IncomingMessage, response: ServerResponse) => void) => {
  const server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  process.env.IMMICH_RENDER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

const json = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
};

// An invented lens and profile, in the contract's shape.
const LENS = {
  make: 'Example',
  model: 'EXAMPLE 12-60mm F3.5-5.6',
  focalLength: 25,
  aperture: 5.6,
  distance: null,
  builtIn: { kind: 'rw2-distortion', chromaticAberration: false, vignetting: false },
  adobe: [
    {
      name: 'Adobe (EXAMPLE 12-60mm F3.5-5.6)',
      file: 'EXAMPLE CAM (EXAMPLE 12-60mm F3.5-5.6) - RAW.lcp',
      digest: '0123456789abcdef0123456789abcdef',
      maker: 'Example',
      model: 'EXAMPLE 12-60mm F3.5-5.6',
      matches: true,
    },
  ],
  lensfun: [{ maker: 'Example', model: 'Example 12-60mm f/3.5-5.6', matches: true }],
};

describe(`${FotufilmRenderRepository.name}: lens`, () => {
  it("reads the original's lens, its built-in correction and the profiles for it", async () => {
    await listen((_, response) => json(response, 200, { width: 10, height: 10, asShotWhite: null, lens: LENS }));

    await expect(new FotufilmRenderRepository().original('/photos/a.RW2')).resolves.toMatchObject({ lens: LENS });
  });

  it('leaves out a profile it could not ask for again, and takes an unknown kind of built-in data as none', async () => {
    const lens = {
      ...LENS,
      builtIn: { kind: 'something-new' },
      adobe: [{ name: 'No file or digest', maker: 'Example', model: 'x', matches: true }, ...LENS.adobe],
    };
    await listen((_, response) => json(response, 200, { width: 10, height: 10, asShotWhite: null, lens }));

    const described = await new FotufilmRenderRepository().original('/photos/a.RW2');

    expect(described.lens?.adobe).toEqual(LENS.adobe);
    expect(described.lens?.builtIn).toEqual({ kind: null, chromaticAberration: false, vignetting: false });
  });

  it('passes a lens profile through as bytes, asked for by file and digest with the path as immich-render mounts it', async () => {
    const blob = Buffer.from('an opaque lens profile blob');
    const urls: string[] = [];
    await listen((request, response) => {
      urls.push(request.url!);
      response.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      response.end(blob);
    });
    process.env.IMMICH_RENDER_ORIGINALS_MAP = '/mnt/library=/photos';
    const { file, digest } = LENS.adobe[0];

    await expect(new FotufilmRenderRepository().lensProfile('/mnt/library/a.RW2', { file, digest })).resolves.toEqual(
      blob,
    );
    await new FotufilmRenderRepository().lensProfile('/mnt/library/a.RW2', { digest });

    const asked = urls.map((url) => new URL(url, 'http://x'));
    expect(asked.map((url) => url.pathname)).toEqual(['/lens-profile', '/lens-profile']);
    expect(Object.fromEntries(asked[0].searchParams)).toEqual({ path: '/photos/a.RW2', file, digest });
    expect(Object.fromEntries(asked[1].searchParams)).toEqual({ path: '/photos/a.RW2', digest });
  });

  it('reports a profile the folder does not have as lens-unavailable', async () => {
    await listen((_, response) => json(response, 404, { error: 'lens-unavailable', message: 'No such profile' }));

    await expect(
      new FotufilmRenderRepository().lensProfile('/photos/a.RW2', { file: 'missing.lcp' }),
    ).rejects.toMatchObject({ code: 'lens-unavailable', status: 404, retryable: false });
  });
});
