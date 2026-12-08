import {
  ENGINE_API_VERSION,
  EngineInsecureContextError,
  EngineUnavailableError,
  EngineVersionError,
  loadEngine,
} from '#lib/engine/engine.ts';

const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;

describe('loadEngine', () => {
  it('reports an engine that was never built as unavailable', async () => {
    await expect(loadEngine('/engine/not-built.js')).rejects.toBeInstanceOf(EngineUnavailableError);
  });

  it.each([8, 10])('refuses a bundle of API version %i, naming the version it found', async (version) => {
    const error = await loadEngine(moduleUrl(`export const ENGINE_API_VERSION = ${version};`)).catch(
      (error_: unknown) => error_,
    );

    expect(error).toBeInstanceOf(EngineVersionError);
    expect((error as EngineVersionError).found).toBe(version);
  });

  it('loads a bundle of API version 9, which ends a session on request', async () => {
    expect(ENGINE_API_VERSION).toBe(9);
    const engine = await loadEngine(moduleUrl('export const ENGINE_API_VERSION = 9;'));
    expect(engine.ENGINE_API_VERSION).toBe(9);
  });
});

describe('loadEngine outside a secure context', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refuses before loading anything: the editor needs HTTPS or localhost', async () => {
    vi.stubGlobal('isSecureContext', false);
    // A bundle that would load: the refusal comes first.
    const error = await loadEngine(moduleUrl('export const ENGINE_API_VERSION = 9;')).catch(
      (error_: unknown) => error_,
    );

    expect(error).toBeInstanceOf(EngineInsecureContextError);
    expect((error as Error).message).toMatch(/HTTPS or on localhost/);
  });
});
