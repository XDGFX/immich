import {
  EngineRequestError,
  MASK_LIMITS as ENGINE_MASK_LIMITS,
  parseEngineRequest,
  // @ts-expect-error the engine's request module is plain JavaScript
} from '../../../engine/request/engine-request.mjs';
import { describe, expect, it } from 'vitest';
import { VIGNETTE_STYLES } from './develop-fields.js';
import {
  CAMERA_PROFILES,
  FILM_BLEACH,
  FILM_GRAIN_MODELS,
  FILM_GRAIN_MOTTLE,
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
import { limitPassed, MASK_BOUNDS, MASK_LIMITS } from './mask-limits.js';
import { defaultBrush, LOCAL_ADJUSTMENTS, newMask, type Mask, type MaskComp } from './masks.js';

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

  it.each([
    { push: -2 },
    { push: 2 },
    { medium: 'endura-premier' },
    ...FILM_BLEACH.map((bleach) => ({ bleach })),
    ...FILM_GRAIN_MODELS.map((grainModel) => ({ grainModel })),
    ...FILM_GRAIN_MOTTLE.map((grainMottle) => ({ grainMottle })),
  ])('accepts the film setting %o (request version 6)', (setting) => {
    const edit = newEdit({ id: 'film', name: 'n' });
    Object.assign(edit.parts.film, { stock: 'portra400' }, setting);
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

    it('needs request version 4 at least: an older request carrying a lens is refused', () => {
      const request = toEngineRequest(withLens((lens) => withLensChoice(lens, { builtIn: true, profile: null })));

      expect(validate({ ...request, requestVersion: 3 })).toBe(false);
    });
  });

  describe('crop (request version 4)', () => {
    const cropped = (crop: Partial<Edit['parts']['crop']>) => {
      const edit = newEdit({ id: 'x', name: 'n' });
      edit.parts.crop = { ...edit.parts.crop, ...crop };
      return edit;
    };
    const { angle } = PART_SCHEMAS.crop;

    it.each([
      [
        'a crop straightened as far as it goes',
        cropped({ left: 0.2, top: 0.3, right: 0.8, bottom: 0.7, angle: angle.max }),
      ],
      [
        'two corners given the other way round',
        cropped({ left: 0.8, top: 0.7, right: 0.2, bottom: 0.3, angle: angle.min }),
      ],
      ['three quarter turns and a mirror, uncropped', cropped({ quarterTurns: 3, mirror: true })],
    ])('accepts %s, and sends it', (_, edit) => {
      expect(toEngineRequest(edit)).toHaveProperty('crop');
      expect(errorsOf(edit)).toEqual([]);
    });

    it('needs request version 4 at least: an older request carrying a crop is refused', () => {
      const request = toEngineRequest(cropped({ quarterTurns: 1 }));

      expect(validate({ ...request, requestVersion: 3 })).toBe(false);
    });
  });

  describe('masks (request version 5)', () => {
    const stroke = (points: number, size = 20) => ({
      ...defaultBrush(),
      size,
      erase: false,
      pts: Array.from({ length: points }, (_, index) => ({ x: (index % 1000) / 1000, y: 0.5 })),
    });
    const brush = (id: string, strokes: ReturnType<typeof stroke>[]): MaskComp => ({
      id,
      kind: 'brush',
      op: 'add',
      invert: false,
      strokes,
    });
    const linear: MaskComp = {
      id: 'l',
      kind: 'linear',
      op: 'subtract',
      invert: true,
      a: { x: 0.5, y: -0.2 },
      b: { x: 0.5, y: 1.3 },
    };
    const radial: MaskComp = {
      id: 'r',
      kind: 'radial',
      op: 'intersect',
      invert: false,
      c: { x: 0.4, y: 0.6 },
      rx: 0.3,
      ry: 0.2,
      angle: 30,
      feather: 60,
    };
    const masked = (masks: Mask[]) => {
      const edit = newEdit({ id: 'masks', name: 'n' });
      edit.parts.masks = masks;
      return edit;
    };
    const mask = (id: string, comps: MaskComp[], adj: Record<string, number> = { exposure: 0.5 }): Mask => ({
      ...newMask({ id, name: id }),
      comps,
      adj,
    });
    const sent = (edit: Edit) => toEngineRequest(edit).masks ?? [];
    const brushes = (edit: Edit) => sent(edit).flatMap((item) => item.comps.filter((comp) => comp.kind === 'brush'));

    it('accepts a mask of each kind of component with every local slider moved, and sends it', () => {
      const every = Object.fromEntries(Object.entries(LOCAL_ADJUSTMENTS).map(([key, range]) => [key, range.max]));
      const edit = masked([
        mask('a', [brush('b', [stroke(40), { ...stroke(3), erase: true }]), linear, radial], every),
      ]);

      expect(sent(edit)).toHaveLength(1);
      expect(errorsOf(edit)).toEqual([]);
    });

    it('needs request version 5: an older request carrying masks is refused', () => {
      const request = toEngineRequest(masked([mask('a', [radial])]));

      expect(request.requestVersion).toBeGreaterThanOrEqual(5);
      expect(validate({ ...request, requestVersion: 4 })).toBe(false);
    });

    it("holds the engine's own limits", () => {
      expect({ points: MASK_LIMITS.totalPoints, strokes: MASK_LIMITS.totalStrokes }).toEqual(ENGINE_MASK_LIMITS);
      // The per-mask bounds are the schema's: one past each of ours is refused.
      const request = toEngineRequest(masked([mask('a', [radial])]));
      const one = request.masks![0];
      const many = <T>(item: T, count: number) => Array.from({ length: count }, () => item);
      expect(validate({ ...request, masks: many(one, MASK_LIMITS.masks) })).toBe(true);
      expect(validate({ ...request, masks: many(one, MASK_LIMITS.masks + 1) })).toBe(false);
      expect(validate({ ...request, masks: [{ ...one, comps: many(one.comps[0], MASK_LIMITS.comps + 1) }] })).toBe(
        false,
      );
    });

    it.each([
      [
        'more masks than an edit may hold',
        masked(Array.from({ length: 40 }, (_, index) => mask(`m${index}`, [radial]))),
      ],
      [
        'more components than a mask may hold',
        masked([
          mask(
            'a',
            Array.from({ length: 40 }, () => radial),
          ),
        ]),
      ],
      [
        'more strokes than a brush may hold',
        masked([
          mask('a', [
            brush(
              'b',
              Array.from({ length: 1200 }, () => stroke(2)),
            ),
          ]),
        ]),
      ],
      ['a stroke longer than a stroke may be', masked([mask('a', [brush('b', [stroke(12_000)])])])],
      [
        'more strokes than a request may carry',
        masked(
          Array.from({ length: 8 }, (_, index) =>
            mask(`m${index}`, [
              brush(
                'b',
                Array.from({ length: 900 }, () => stroke(2)),
              ),
            ]),
          ),
        ),
      ],
      [
        'more brush points than a request may carry',
        masked(Array.from({ length: 30 }, (_, index) => mask(`m${index}`, [brush('b', [stroke(9000)])]))),
      ],
    ])('sends masks with %s cut to what the engine takes, so the photograph still renders', (_, edit) => {
      expect(limitPassed(edit.parts.masks)).not.toBeNull();
      expect(errorsOf(edit)).toEqual([]);
    });

    it('holds a brush to the largest size the engine takes', () => {
      const edit = masked([mask('a', [brush('b', [stroke(5, MASK_BOUNDS.size.max + 500)])])]);
      const [comp] = brushes(edit);

      expect(comp.kind === 'brush' && comp.strokes[0].size).toBe(MASK_BOUNDS.size.max);
      expect(errorsOf(edit)).toEqual([]);
    });

    it('thins a long stroke evenly and keeps its two ends', () => {
      const long = stroke(12_000);
      const [comp] = brushes(masked([mask('a', [brush('b', [long])])]));
      const pts = comp.kind === 'brush' ? comp.strokes[0].pts : [];

      expect(pts).toHaveLength(MASK_LIMITS.points);
      expect([pts[0], pts.at(-1)]).toEqual([long.pts[0], long.pts.at(-1)]);
    });

    it('leaves masks inside the limits exactly as they are', () => {
      const edit = masked([mask('a', [brush('b', [stroke(40), stroke(7)]), linear, radial])]);

      expect(sent(edit)[0].comps).toEqual(edit.parts.masks[0].comps.map(({ id: _id, ...comp }) => comp));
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
