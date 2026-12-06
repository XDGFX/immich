// @ts-expect-error the engine's request module is plain JavaScript
import { EngineRequestError, parseEngineRequest } from '../../../engine/request/engine-request.mjs';
import { describe, expect, it } from 'vitest';
import { VIGNETTE_STYLES } from './develop-fields.js';
import {
  CAMERA_PROFILES,
  newEdit,
  PANEL_PART_NAMES,
  PART_NAMES,
  PART_SCHEMAS,
  type Edit,
  type Field,
  type LensPart,
} from './edit.js';
import { toEngineRequest } from './engine-request.js';
import { CURVE_MAX_POINTS, type Point } from './field.js';
import { withLensChoice } from './lens.js';

// The engine half's contract: the request every host renders. The edit model's mapping must always
// produce a request that engine/request/schema.json accepts, at every control's extremes. The check
// is the contract's own (`parseEngineRequest`, which both hosts render through), so the schema and
// its reading are the ones the engine uses.
const errorsOf = (edit: Edit) => {
  try {
    parseEngineRequest(toEngineRequest(edit));
    return [];
  } catch (error) {
    return [(error as Error).message];
  }
};
const validate = (request: unknown) => {
  try {
    parseEngineRequest(request);
    return true;
  } catch (error) {
    if (error instanceof EngineRequestError) {
      return false;
    }
    throw error;
  }
};

/** An edit with every slider at one end of its range. */
const atExtreme = (end: 'min' | 'max') => {
  const edit = newEdit({ id: `extreme-${end}`, name: 'n' });
  for (const part of PART_NAMES) {
    for (const [key, field] of Object.entries(PART_SCHEMAS[part] as Record<string, Field>)) {
      if (field.kind === 'number') {
        (edit.parts[part] as Record<string, unknown>)[key] = field[end];
      }
    }
  }
  edit.parts.film.stock = 'portra400';
  return edit;
};

describe('the engine request against engine/request/schema.json', () => {
  it('accepts a new edit', () => {
    expect(errorsOf(newEdit({ id: 'new', name: 'n' }))).toEqual([]);
  });

  it.each(['min', 'max'] as const)('accepts an edit with every control at its %s', (end) => {
    expect(errorsOf(atExtreme(end))).toEqual([]);
  });

  it('accepts every panel switched off', () => {
    const edit = atExtreme('max');
    for (const part of PANEL_PART_NAMES) {
      edit.parts[part].enabled = false;
    }
    expect(errorsOf(edit)).toEqual([]);
  });

  it.each(CAMERA_PROFILES)('accepts the camera profile %s', (name) => {
    const edit = newEdit({ id: 'profile', name: 'n' });
    edit.parts.cameraProfile.name = name;
    expect(errorsOf(edit)).toEqual([]);
  });

  it('accepts Film off with Grain on', () => {
    const edit = newEdit({ id: 'grain', name: 'n' });
    edit.parts.film.enabled = false;
    edit.parts.film.stock = null;
    Object.assign(edit.parts.grain, { amount: 40, size: 35, roughness: 60 });
    expect(errorsOf(edit)).toEqual([]);
  });

  it('accepts point curves as Lightroom allows them: falling, and with the most points a curve may have', () => {
    const edit = newEdit({ id: 'curves', name: 'n' });
    edit.parts.light.curveRgb = [
      [0, 255],
      [128, 40],
      [255, 0],
    ];
    edit.parts.light.curveRed = Array.from({ length: CURVE_MAX_POINTS }, (_, index): Point => [
      index * 8,
      255 - index * 8,
    ]);
    expect(errorsOf(edit)).toEqual([]);
  });

  it.each(VIGNETTE_STYLES)('accepts the vignette style %s', (style) => {
    const edit = newEdit({ id: 'vignette', name: 'n' });
    Object.assign(edit.parts.effects, { vignetteAmount: -40, vignetteStyle: style });
    expect(errorsOf(edit)).toEqual([]);
  });

  it("accepts black and white, and our halation standing in for a film's", () => {
    const edit = atExtreme('max');
    edit.parts.colour.blackAndWhite = true;
    edit.parts.effects.ownHalation = true;
    expect(errorsOf(edit)).toEqual([]);
  });

  describe('lens corrections (request version 4)', () => {
    const adobe = {
      source: 'adobe',
      name: 'Adobe (EXAMPLE 18-55mm F3.5-5.6 KIT)',
      file: 'EXAMPLE CAM (EXAMPLE 18-55mm F3.5-5.6 KIT) - RAW.lcp',
      digest: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      maker: 'Example',
      model: 'EXAMPLE 18-55mm F3.5-5.6 KIT',
    } as const;
    const lensfun = { source: 'lensfun', maker: 'Example', model: 'Example 18-55mm f/3.5-5.6 Kit' } as const;
    const withLens = (change: (lens: LensPart) => LensPart) => {
      const edit = newEdit({ id: 'lens', name: 'n' });
      edit.parts.lens = change(edit.parts.lens);
      return edit;
    };

    it.each([
      [
        'the original’s built-in correction',
        withLens((lens) => withLensChoice(lens, { builtIn: true, profile: null })),
      ],
      [
        'an Adobe profile, by file and digest',
        withLens((lens) => withLensChoice(lens, { builtIn: false, profile: adobe })),
      ],
      ['a Lensfun profile', withLens((lens) => withLensChoice(lens, { builtIn: false, profile: lensfun }))],
      [
        'a profile kept under built-in correction',
        withLens((lens) => withLensChoice(lens, { builtIn: true, profile: adobe })),
      ],
      [
        'a profile switched off, with manual distortion and vignetting',
        withLens((lens) => ({
          ...withLensChoice(lens, { builtIn: false, profile: adobe }),
          enabled: false,
          manualDistortion: -20,
          vignetteAmount: 35,
          vignetteMidpoint: 30,
        })),
      ],
    ])('accepts %s, and sends it', (_, edit) => {
      expect(toEngineRequest(edit)).toHaveProperty('lens');
      expect(errorsOf(edit)).toEqual([]);
    });

    it('sends the request as version 4, which is what carries a lens', () => {
      const request = toEngineRequest(withLens((lens) => withLensChoice(lens, { builtIn: true, profile: null })));

      expect(request.requestVersion).toBe(4);
      expect(validate({ ...request, requestVersion: 3 })).toBe(false);
    });
  });

  it('needs the splits kept apart: the schema refuses the splits every control at its minimum would send', () => {
    const request = toEngineRequest(newEdit({ id: 'x', name: 'n' }));
    const meeting = { ...request.curve.parametric, shadowSplit: 0, midtoneSplit: 0, highlightSplit: 0 };

    expect(validate({ ...request, curve: { ...request.curve, parametric: meeting } })).toBe(false);
  });

  it('is a check that can fail: the schema refuses an unknown field and a value out of range', () => {
    const request = toEngineRequest(newEdit({ id: 'x', name: 'n' }));

    expect(validate({ ...request, light: { ...request.light, brightness: 0 } })).toBe(false);
    expect(validate({ ...request, colour: { ...request.colour, saturation: 3 } })).toBe(false);
  });
});
