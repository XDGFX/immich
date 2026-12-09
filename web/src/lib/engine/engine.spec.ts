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

  it.each([10, 12])('refuses a bundle of API version %i, naming the version it found', async (version) => {
    const error = await loadEngine(moduleUrl(`export const ENGINE_API_VERSION = ${version};`)).catch(
      (error_: unknown) => error_,
    );

    expect(error).toBeInstanceOf(EngineVersionError);
    expect((error as EngineVersionError).found).toBe(version);
  });

  it('loads a bundle of API version 11, which hands a presented frame over whole', async () => {
    expect(ENGINE_API_VERSION).toBe(11);
    const engine = await loadEngine(moduleUrl('export const ENGINE_API_VERSION = 11;'));
    expect(engine.ENGINE_API_VERSION).toBe(11);
  });
});

describe('loadEngine outside a secure context', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refuses before loading anything: the editor needs HTTPS or localhost', async () => {
    vi.stubGlobal('isSecureContext', false);
    // A bundle that would load: the refusal comes first.
    const error = await loadEngine(moduleUrl('export const ENGINE_API_VERSION = 11;')).catch(
      (error_: unknown) => error_,
    );

    expect(error).toBeInstanceOf(EngineInsecureContextError);
    expect((error as Error).message).toMatch(/HTTPS or on localhost/);
  });
});
