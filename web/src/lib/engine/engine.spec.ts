import { ENGINE_API_VERSION, EngineUnavailableError, loadEngine } from '#lib/engine/engine.ts';

const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;

describe('loadEngine', () => {
  it('reports an engine that was never built as unavailable', async () => {
    await expect(loadEngine('/engine/not-built.js')).rejects.toBeInstanceOf(EngineUnavailableError);
  });

  it('refuses a bundle of another API version', async () => {
    const other = moduleUrl(`export const ENGINE_API_VERSION = ${ENGINE_API_VERSION + 1};`);
    await expect(loadEngine(other)).rejects.not.toBeInstanceOf(EngineUnavailableError);
    await expect(loadEngine(other)).rejects.toThrow(String(ENGINE_API_VERSION + 1));
  });

  it('loads a bundle of this API version', async () => {
    const engine = await loadEngine(moduleUrl(`export const ENGINE_API_VERSION = ${ENGINE_API_VERSION};`));
    expect(engine.ENGINE_API_VERSION).toBe(ENGINE_API_VERSION);
  });
});
