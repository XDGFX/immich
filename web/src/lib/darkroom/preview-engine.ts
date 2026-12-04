// Immich fork: the editor's preview through the browser engine. The edit model maps an edit to the
// engine request; a bundle of API version 1 (#29's) still takes Fotufilm's own edit, so the request
// is turned into that, with the controls Fotufilm already has.
import { type Engine, type EngineEdit, type EngineRender } from '#lib/engine/engine.ts';
import type { EngineRequest } from '@immich/edit-model';

/** A preview frame slower than this drops resolution while a slider is dragged. */
export const FRAME_BUDGET_MS = 50;

const BANDS = ['shadows', 'midtones', 'highlights'] as const;
const AXES = ['warmth', 'tint', 'level'] as const;
const capital = (word: string) => word[0].toUpperCase() + word.slice(1);

/** The request as Fotufilm's editor edit, for bundles that predate the engine request. */
export const toFotufilmEdit = (engine: Pick<Engine, 'filmEdit'>, request: EngineRequest): EngineEdit => {
  const { film, light, colour, grade } = request;
  const edit = engine.filmEdit(film.enabled ? film.stock : null) as EngineEdit & { params: Record<string, number> };
  const params = edit.params;
  if (light.enabled) {
    Object.assign(params, {
      ev: light.exposure,
      temperature: light.temperature,
      tint: light.tint,
      highlights: light.highlights,
      shadows: light.shadows,
    });
  }
  if (colour.enabled) {
    Object.assign(params, { saturation: colour.saturation, vibrance: colour.vibrance });
  }
  if (film.enabled) {
    params.grain = film.grain;
  }
  if (grade.enabled) {
    for (const band of BANDS) {
      for (const axis of AXES) {
        params[`grade${capital(band)}${capital(axis)}`] = grade[band][axis];
      }
    }
  }
  return { ...edit, seed: request.seed };
};

export const renderRequest = (
  engine: Engine,
  session: unknown,
  image: unknown,
  request: EngineRequest,
  maxEdge: number,
): Promise<EngineRender> =>
  engine.render(session, image, engine.ENGINE_API_VERSION >= 2 ? request : toFotufilmEdit(engine, request), {
    maxEdge,
  });
