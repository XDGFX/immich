import { ENGINE_API_VERSION, EngineUnavailableError, EngineVersionError, loadEngine } from '#lib/engine/engine.ts';

const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;

describe('loadEngine', () => {
  it('reports an engine that was never built as unavailable', async () => {
    await expect(loadEngine('/engine/not-built.js')).rejects.toBeInstanceOf(EngineUnavailableError);
  });

  it.each([4, 6])('refuses a bundle of API version %i, naming the version it found', async (version) => {
    const error = await loadEngine(moduleUrl(`export const ENGINE_API_VERSION = ${version};`)).catch(
      (error_: unknown) => error_,
    );

    expect(error).toBeInstanceOf(EngineVersionError);
    expect((error as EngineVersionError).found).toBe(version);
  });

  it('loads a bundle of API version 5, which renders request version 4 (crop and lens corrections)', async () => {
    expect(ENGINE_API_VERSION).toBe(5);
    const engine = await loadEngine(moduleUrl('export const ENGINE_API_VERSION = 5;'));
    expect(engine.ENGINE_API_VERSION).toBe(5);
  });
});
