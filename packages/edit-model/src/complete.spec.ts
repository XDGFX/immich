import { describe, expect, it } from 'vitest';
import { completeEdit } from './complete.js';
import { newEdit, type Edit } from './edit.js';
import { toEngineRequest } from './engine-request.js';

/** An edit as a build before Lens, Detail, Effects and masks stored it: four parts and several fields short. */
const older = () => {
  const edit = newEdit({ id: 'old', name: 'Portra 400 · 4 Dec 2026' }) as unknown as {
    parts: Record<string, Record<string, unknown> | undefined>;
  };
  delete edit.parts.lens;
  delete edit.parts.detail;
  delete edit.parts.effects;
  delete edit.parts.masks;
  delete edit.parts.light!.texture;
  delete edit.parts.light!.curveRgb;
  delete edit.parts.colour!.blackAndWhite;
  edit.parts.light!.exposure = 0.5;
  edit.parts.film!.stock = 'portra400';
  return edit as unknown as Edit;
};

describe('completeEdit', () => {
  it('gives an older edit the parts and fields it lacks at their defaults, and keeps what it has', () => {
    const expected = newEdit({ id: 'old', name: 'Portra 400 · 4 Dec 2026' });
    expected.parts.light.exposure = 0.5;
    expected.parts.film.stock = 'portra400';

    expect(completeEdit(older())).toEqual(expected);
  });

  it('makes an older edit one the engine request can be built from', () => {
    expect(() => toEngineRequest(older())).toThrow();

    expect(toEngineRequest(completeEdit(older()))).toMatchObject({
      light: { exposure: 0.5, texture: 0 },
      sharpening: { enabled: true, amount: 0 },
      effects: { enabled: true },
    });
  });

  it('leaves a current edit as it is', () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    edit.parts.effects.vignetteAmount = -20;

    expect(completeEdit(edit)).toEqual(edit);
  });
});
