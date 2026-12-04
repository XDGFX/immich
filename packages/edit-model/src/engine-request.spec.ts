import { describe, expect, it } from 'vitest';
import { newEdit } from './edit.js';
import { toEngineRequest } from './engine-request.js';

describe('toEngineRequest', () => {
  it("maps each control onto the engine request's units (engine/request/examples/light-and-colour.json)", () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    Object.assign(edit.parts.film, { stock: 'portra400', strength: 70, grain: 50 });
    Object.assign(edit.parts.light, {
      temperature: 5200,
      tint: 12,
      exposure: 0.4,
      highlights: -50,
      shadows: 30,
      contrast: 35,
      whites: -20,
      blacks: 15,
    });
    Object.assign(edit.parts.colour, { vibrance: 25, saturation: -10 });
    Object.assign(edit.parts.grade, { shadowsWarmth: -20, shadowsTint: 10, shadowsLevel: 5, highlightsWarmth: 30 });

    expect(toEngineRequest(edit)).toEqual({
      requestVersion: 1,
      processVersion: 1,
      film: { enabled: true, stock: 'portra400', strength: 70, grain: 0.5, halation: 0 },
      light: {
        enabled: true,
        temperature: 5200,
        tint: 12,
        exposure: 0.4,
        highlights: -0.5,
        shadows: 0.3,
        contrast: 35,
        whites: -20,
        blacks: 15,
      },
      colour: { enabled: true, vibrance: 0.25, saturation: 0.9 },
      grade: {
        enabled: true,
        shadows: { warmth: -0.2, tint: 0.1, level: 0.05 },
        midtones: { warmth: 0, tint: 0, level: 0 },
        highlights: { warmth: 0.3, tint: 0, level: 0 },
      },
      grain: { enabled: true, amount: 0, size: 25, roughness: 50 },
      seed: 0,
    });
  });

  it("passes each panel's switch, and the process version the edit was made with", () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    edit.processVersion = 1;
    for (const part of Object.values(edit.parts)) {
      part.enabled = false;
    }

    const request = toEngineRequest(edit);

    expect([
      request.film.enabled,
      request.light.enabled,
      request.colour.enabled,
      request.grade.enabled,
      request.grain.enabled,
    ]).toEqual([false, false, false, false, false]);
    expect(request.processVersion).toBe(1);
  });

  it('keeps our grain with Film off', () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    edit.parts.film.enabled = false;
    Object.assign(edit.parts.grain, { amount: 40, size: 35, roughness: 60 });

    expect(toEngineRequest(edit)).toMatchObject({
      film: { enabled: false },
      grain: { enabled: true, amount: 40, size: 35, roughness: 60 },
    });
  });

  it('renders a new edit with no film chosen as Film off', () => {
    expect(toEngineRequest(newEdit({ id: 'e', name: 'n' })).film).toMatchObject({ stock: null });
  });
});
