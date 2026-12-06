// Immich fork: the original as the preview opened it, for anything else that renders the edit
// (the Detail panel's 1:1 view). `requestFor` is the preview's own, so both render one request.
import type { Engine } from '#lib/engine/engine.ts';
import type { Edit, EngineRequest } from '@immich/edit-model';

export type PreviewSource = {
  engine: Engine;
  /** The opened original, as `engine.openOriginal` gave it. */
  image: unknown;
  requestFor: (edit: Edit) => EngineRequest;
};
