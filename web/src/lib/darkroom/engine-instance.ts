// Immich fork: one browser engine for the editor, loaded on first use and shared by the preview,
// the stock list and the film signatures.
import { loadEngine, type Engine } from '#lib/engine/engine.ts';

let engine: Promise<Engine> | undefined;

export const getEngine = () => {
  engine ??= loadEngine().catch((error: unknown) => {
    engine = undefined;
    throw error;
  });
  return engine;
};
