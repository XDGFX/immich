import { describe, expect, it } from 'vitest';
import { newEdit, PANEL_PART_NAMES } from './edit.js';
import { ENGINE_REQUEST_VERSION, grainSeed, toEngineRequest } from './engine-request.js';

/** The film settings at the stock's own, in Fotufilm's units: what renders as a request without them. */
const OWN_FILM_SETTINGS = {
  push: 0,
  bleach: 0,
  expired: 0,
  grainModel: 'clump',
  grainMottle: 'film',
  grainSize: 1,
  colourGrain: 1,
  medium: null,
};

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

    const { requestVersion, processVersion, film, light, colour, grade, grain, seed } = toEngineRequest(edit);

    expect({ requestVersion, processVersion, film, light, colour, grade, grain, seed }).toEqual({
      requestVersion: ENGINE_REQUEST_VERSION,
      processVersion: 1,
      film: { enabled: true, stock: 'portra400', strength: 70, grain: 0.5, halation: 0, ...OWN_FILM_SETTINGS },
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
        texture: 0,
        clarity: 0,
        dehaze: 0,
      },
      colour: { enabled: true, vibrance: 0.25, saturation: 0.9 },
      grade: {
        enabled: true,
        shadows: { warmth: -0.2, tint: 0.1, level: 0.05 },
        midtones: { warmth: 0, tint: 0, level: 0 },
        highlights: { warmth: 0.3, tint: 0, level: 0 },
      },
      grain: { enabled: true, amount: 0, size: 25, roughness: 50 },
      seed: grainSeed('e'),
    });
  });

  it("passes each panel's switch, and the process version the edit was made with", () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    edit.processVersion = 1;
    for (const part of PANEL_PART_NAMES.map((name) => edit.parts[name])) {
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

  it("sends the film's strength and halation as the contract takes them: % and stops, unchanged", () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    Object.assign(edit.parts.film, { stock: 'portra400', strength: 160, halation: -2.5 });

    expect(toEngineRequest(edit).film).toEqual({
      enabled: true,
      stock: 'portra400',
      strength: 160,
      grain: 1,
      halation: -2.5,
      ...OWN_FILM_SETTINGS,
    });
  });

  it("sends the film settings in Fotufilm's units: stops, a bleach fraction, years and multipliers", () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    Object.assign(edit.parts.film, {
      stock: 'portra400',
      push: -2,
      bleach: 'half',
      expired: 7,
      grainModel: 'film',
      grainMottle: 'moderate',
      grainSize: 250,
      colourGrain: 35,
    });

    const { push, bleach, expired, grainModel, grainMottle, grainSize, colourGrain } = toEngineRequest(edit).film;
    expect({ push, bleach, expired, grainModel, grainMottle, grainSize, colourGrain }).toEqual({
      push: -2,
      bleach: 0.5,
      expired: 7,
      grainModel: 'film',
      grainMottle: 'moderate',
      grainSize: 2.5,
      colourGrain: 0.35,
    });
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

  it("seeds the grain with the 32-bit FNV-1a hash of the edit id's UTF-8 bytes", () => {
    // Reference values computed outside this code (Python, the published FNV-1a constants).
    expect(['', 'a', 'foobar', 'édit-1'].map(grainSeed)).toEqual([2166136261, 3826002220, 3214735720, 3284036292]);
    expect(toEngineRequest(newEdit({ id: '5f1c2a7e-0d7b-4a51-9c39-2e4f0b9d6a11', name: 'n' })).seed).toBe(1734514894);
  });

  it('gives two edits of one original different grain, and one edit the same grain every time', () => {
    const seedOf = (id: string) => toEngineRequest(newEdit({ id, name: 'n' })).seed;

    expect(seedOf('session-1')).toBe(seedOf('session-1'));
    expect(seedOf('session-1')).not.toBe(seedOf('session-2'));
  });

  it('sends the camera profile by name, and leaves it out for Camera default', () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    expect(toEngineRequest(edit)).not.toHaveProperty('cameraProfile');

    edit.parts.cameraProfile.name = 'Adobe Standard';
    expect(toEngineRequest(edit).cameraProfile).toBe('Adobe Standard');
  });

  it('renders Camera default in place of a profile the caller cannot serve, without touching the edit', () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    edit.parts.cameraProfile.name = 'Adobe Color';

    expect(toEngineRequest(edit, { cameraProfile: null })).not.toHaveProperty('cameraProfile');
    expect(edit.parts.cameraProfile.name).toBe('Adobe Color');
  });
});
