import { newEdit, toEngineRequest } from '@immich/edit-model';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';
import {
  FotufilmRenderRepository,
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

    expect(rendered.equals(image)).toBe(true);
  });

  it('waits for an engine that is still starting', async () => {
    let calls = 0;
    await listen((_, __, response) =>
      ++calls < 3 ? failure(response, 503, 'starting') : png(response, Buffer.from('ok')),
    );

    await expect(repository().render({ originalPath: '/photos/a.jpg', edit })).resolves.toEqual(Buffer.from('ok'));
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

    await expect(repository().render({ originalPath: '/photos/a.jpg', edit })).resolves.toEqual(Buffer.from('ok'));
    expect(calls).toBe(2);
  });

  it('retries a refused connection while the container restarts', async () => {
    const port = await freePort();
    process.env.IMMICH_RENDER_URL = `http://127.0.0.1:${port}`;
    const render = repository().render({ originalPath: '/photos/a.jpg', edit });
    setTimeout(() => void listen((_, __, response) => png(response, Buffer.from('ok')), port), 50);

    await expect(render).resolves.toEqual(Buffer.from('ok'));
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

    await expect(render.render({ originalPath: '/photos/a.jpg', edit })).resolves.toEqual(Buffer.from('ok'));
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
});
