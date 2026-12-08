import type { Control } from '#lib/darkroom/controls.ts';
import {
  DEVELOP_PANELS,
  HALATION_CONTROLS,
  MIXER_CONTROLS,
  changedCount,
  nameRepeats,
  needsAFilm,
  offered,
  waitsFor,
} from '#lib/darkroom/develop-controls.ts';
import { HSL_BANDS, SPLIT_GAP, newEdit } from '@immich/edit-model';
import type { Translations } from 'svelte-i18n';

const parts = () => newEdit({ id: 'e', name: 'n' }).parts;
const controlsOf = (part: string) =>
  DEVELOP_PANELS.find((panel) => panel.part === part)!.groups.flatMap((group) => group.controls);
const lightControl = (key: string) => controlsOf('light').find((item) => item.key === key)!;

describe('the develop panels', () => {
  it('are in engine order, with Lens after Film, Detail after Colour and Effects after Grain', () => {
    expect(DEVELOP_PANELS.map((panel) => panel.part)).toEqual([
      'film',
      'lens',
      'light',
      'colour',
      'detail',
      'grade',
      'grain',
      'effects',
    ]);
  });

  it('give each group with an editor of its own that editor: development, paper, curve, mixer, 1:1 view, grain, vignette style, halation', () => {
    const editors = DEVELOP_PANELS.flatMap((panel) =>
      panel.groups.filter((group) => group.editor).map((group) => [panel.part, group.editor]),
    );

    expect(editors).toEqual([
      ['film', 'film-development'],
      ['film', 'film-paper'],
      ['light', 'curve'],
      ['colour', 'mixer'],
      ['detail', 'loupe'],
      ['grain', 'film-grain'],
      ['effects', 'vignette-style'],
      ['effects', 'halation'],
    ]);
  });

  it('name every slider in a panel differently, so each can be told from the rest', () => {
    for (const panel of DEVELOP_PANELS) {
      const labels = panel.groups.flatMap((group) => group.controls).map((item) => item.label);
      const expected = panel.part === 'grade' ? 3 : labels.length;

      expect(new Set(labels).size, panel.part).toBe(expected);
    }
  });

  it("have the mixer's eight bands in Lightroom's order on each axis", () => {
    for (const [axis, controls] of Object.entries(MIXER_CONTROLS)) {
      expect(controls.map((item) => item.key)).toEqual(
        HSL_BANDS.map((band) => `${axis}${band[0].toUpperCase()}${band.slice(1)}`),
      );
    }
    expect(Object.keys(MIXER_CONTROLS)).toEqual(['hue', 'saturation', 'luminance', 'mix']);
  });

  it("show halation in the engine's own three numbers", () => {
    expect(HALATION_CONTROLS.map((item) => [item.key, item.min, item.max, item.default])).toEqual([
      ['halationAmount', 0, 100, 0],
      ['halationRadius', 0, 1000, 150],
      ['halationColour', 0, 1, 0],
    ]);
  });
});

describe("the parametric curve's splits", () => {
  it('stop a split one step short of its neighbour', () => {
    const edit = parts();

    expect(lightControl('curveMidtoneSplit').limit!(90, edit)).toBe(edit.light.curveHighlightSplit - SPLIT_GAP);
    expect(lightControl('curveMidtoneSplit').limit!(5, edit)).toBe(edit.light.curveShadowSplit + SPLIT_GAP);
    expect(lightControl('curveShadowSplit').limit!(70, edit)).toBe(edit.light.curveMidtoneSplit - SPLIT_GAP);
    expect(lightControl('curveHighlightSplit').limit!(60, edit)).toBe(60);
  });
});

describe('changedCount', () => {
  it('counts the values that have moved, a curve and the treatment among them', () => {
    const edit = parts();
    expect(changedCount('light', edit)).toBe(0);

    edit.light.exposure = 0.5;
    edit.light.curveRed = [
      [0, 0],
      [128, 150],
      [255, 255],
    ];
    edit.colour.blackAndWhite = true;
    edit.colour.mixBlue = -20;

    expect(changedCount('light', edit)).toBe(2);
    expect(changedCount('colour', edit)).toBe(2);
  });

  it("does not count a panel's switch, the film chosen, or that halation is set", () => {
    const edit = parts();
    edit.film.stock = 'portra400';
    edit.film.enabled = false;
    Object.assign(edit.effects, { ownHalation: true, halationAmount: 4 });

    expect(changedCount('film', edit)).toBe(0);
    expect(changedCount('effects', edit)).toBe(1);
  });
});

describe('where grain and halation are set', () => {
  const placed = DEVELOP_PANELS.flatMap((panel) =>
    panel.groups.flatMap((group) =>
      group.controls.map((each) => ({ panel: panel.part, at: `${each.part}.${each.key}` })),
    ),
  );

  it("sets each grain in the Grain panel, the film's own as a share of the film's", () => {
    expect(placed.filter(({ at }) => at === 'film.grain')).toEqual([{ panel: 'grain', at: 'film.grain' }]);
    expect(placed.filter(({ at }) => at.startsWith('grain.')).map(({ panel }) => panel)).toEqual([
      'grain',
      'grain',
      'grain',
    ]);
  });

  it("sets halation in one place only, the Effects panel's, in the engine's own numbers", () => {
    expect(placed.some(({ at }) => at === 'film.halation')).toBe(false);
    expect(HALATION_CONTROLS.length).toBeGreaterThan(0);
  });

  it('leaves the Film panel only what is the film itself: its strength and how it was kept and developed', () => {
    expect(placed.filter(({ panel }) => panel === 'film').map(({ at }) => at)).toEqual([
      'film.strength',
      'film.expired',
    ]);
  });
});

describe('white balance', () => {
  const temperature = DEVELOP_PANELS.flatMap((panel) => panel.groups.flatMap((group) => group.controls)).find(
    (each) => each.part === 'light' && each.key === 'temperature',
  )!;

  it('reads as the shift from the light as shot, which its default leaves alone', () => {
    expect(temperature.format(temperature.default)).toBe('±0 K');
    expect(temperature.format(temperature.default + 300)).toBe('+300 K');
    expect(temperature.format(temperature.default - 1200)).toBe('−1200 K');
  });

  it('can be set to any whole kelvin, its default among them', () => {
    expect(temperature.step).toBe(1);
  });
});

describe('needsAFilm', () => {
  it("is true of every Film control with No film, and of none once a film is chosen or for another panel's", () => {
    const edit = parts();
    edit.film.stock = null;
    const film = controlsOf('film');
    expect(film.length).toBeGreaterThan(0);
    expect(film.every((each) => needsAFilm(each, edit))).toBe(true);
    expect(needsAFilm(controlsOf('light')[0], edit)).toBe(false);

    edit.film.stock = 'portra400';
    expect(film.some((each) => needsAFilm(each, edit))).toBe(false);
  });
});

describe('offered', () => {
  const grainControl = (key: string) => controlsOf('grain').find((item) => item.part === 'film' && item.key === key)!;

  it("shows the film grain model's size and colour only with that model, and colour only for a colour film", () => {
    const edit = parts();
    edit.film.stock = 'portra400';
    expect([offered(grainControl('grain'), edit), offered(grainControl('grainSize'), edit)]).toEqual([true, false]);

    edit.film.grainModel = 'film';
    expect([offered(grainControl('grainSize'), edit), offered(grainControl('colourGrain'), edit)]).toEqual([
      true,
      true,
    ]);

    edit.film.stock = 'trix400';
    expect([offered(grainControl('grainSize'), edit), offered(grainControl('colourGrain'), edit)]).toEqual([
      true,
      false,
    ]);
  });

  it('shows every control of another kind', () => {
    expect(controlsOf('light').every((each) => offered(each, parts()))).toBe(true);
  });
});

describe('the units a slider shows', () => {
  const find = (part: string, key: string) =>
    [...DEVELOP_PANELS.flatMap((panel) => panel.groups.flatMap((group) => group.controls)), ...HALATION_CONTROLS].find(
      (each) => each.part === part && each.key === key,
    )!;

  it('gives exposure in stops, and the halo colour as a share like every other amount', () => {
    expect(find('light', 'exposure').format(1.5)).toBe('+1.50 EV');
    expect(find('light', 'exposure').format(-0.25)).toBe('−0.25 EV');
    expect(find('effects', 'halationColour').format(0.35)).toBe('35 %');
  });
});

describe('nameRepeats', () => {
  const english: Record<string, string> = {
    darkroom_control_highlights: 'Highlights',
    darkroom_control_curve_highlights: 'Highlights',
    darkroom_control_halation_amount: 'Amount',
    darkroom_control_post_crop_vignette_amount: 'Amount',
  };
  const t = (key: Translations) => english[key] ?? key;

  it("is true of a slider whose name another in its panel shares, counting Effects' halation", () => {
    expect(nameRepeats('light', 'darkroom_control_highlights', t)).toBe(true);
    expect(nameRepeats('light', 'darkroom_control_exposure', t)).toBe(false);
    expect(nameRepeats('effects', 'darkroom_control_halation_amount', t)).toBe(true);
    expect(nameRepeats('effects', 'darkroom_control_post_crop_vignette_amount', t)).toBe(true);
  });
});

describe('waitsFor', () => {
  const at = (part: 'light' | 'colour' | 'detail' | 'effects', key: string) => ({ part, key }) as Control;

  it('names the slider a dependent one waits for, while that one is at rest', () => {
    const edit = parts();
    expect(waitsFor(at('detail', 'sharpenMasking'), edit)).toBe('darkroom_control_amount');
    expect(waitsFor(at('effects', 'vignetteFeather'), edit)).toBe('darkroom_control_post_crop_vignette_amount');
    expect(waitsFor(at('effects', 'halationColour'), edit)).toBe('darkroom_control_halation_amount');
    expect(waitsFor(at('colour', 'splitShadowHue'), edit)).toBe('darkroom_control_shadow_saturation');
    expect(waitsFor(at('light', 'curveMidtoneSplit'), edit)).toBe('darkroom_group_curve');

    edit.detail.sharpenAmount = 40;
    edit.light.curveDarks = 10;
    edit.colour.splitHighlightSaturation = 20;
    expect(waitsFor(at('detail', 'sharpenMasking'), edit)).toBeNull();
    expect(waitsFor(at('light', 'curveMidtoneSplit'), edit)).toBeNull();
    expect(waitsFor(at('colour', 'splitBalance'), edit)).toBeNull();
    expect(waitsFor(at('colour', 'splitShadowHue'), edit)).toBe('darkroom_control_shadow_saturation');
  });

  it('is null for a slider that acts on its own', () => {
    expect(waitsFor(at('light', 'exposure'), parts())).toBeNull();
    expect(waitsFor(at('detail', 'sharpenAmount'), parts())).toBeNull();
  });
});
