import { asSliderValues, shownHalation, withHalation, withoutHalation } from '#lib/darkroom/halation.ts';
import { PART_SCHEMAS, newEdit } from '@immich/edit-model';

const effects = (fields: Record<string, unknown> = {}) => ({
  ...newEdit({ id: 'e', name: 'n' }).parts.effects,
  ...fields,
});
/** A film's halation as the sliders hold it. */
const film = { amount: 3.1, radius: 90, colour: 0.05 };
const { halationAmount, halationRadius, halationColour } = PART_SCHEMAS.effects;
const rest = { amount: halationAmount.default, radius: halationRadius.default, colour: halationColour.default };

describe('asSliderValues', () => {
  it("puts a film's halation on each slider's step", () => {
    expect(asSliderValues({ amount: 3.0732, radius: 152.4, colour: 0.0349 })).toEqual({
      amount: 3.1,
      radius: 152,
      colour: 0.03,
    });
  });

  it('keeps it inside what the sliders reach', () => {
    expect(asSliderValues({ amount: 140, radius: 4000, colour: 1.5 })).toEqual({
      amount: halationAmount.max,
      radius: halationRadius.max,
      colour: halationColour.max,
    });
  });
});

describe('what the sliders show', () => {
  it("is the film's own halation while ours is not set", () => {
    expect(shownHalation(effects(), film)).toEqual(film);
  });

  it('is nothing added with no film', () => {
    expect(shownHalation(effects(), null)).toEqual(rest);
  });

  it('is ours once set, film or not', () => {
    const own = effects({ ownHalation: true, halationAmount: 8, halationRadius: 200, halationColour: 0.4 });

    expect(shownHalation(own, film)).toEqual({ amount: 8, radius: 200, colour: 0.4 });
    expect(shownHalation(own, null)).toEqual({ amount: 8, radius: 200, colour: 0.4 });
  });
});

describe('moving a slider', () => {
  it("starts from the film's values: the first move sets ours, with the other two as the film has them", () => {
    expect(withHalation(effects(), film, 'amount', 6)).toEqual({
      ownHalation: true,
      halationAmount: 6,
      halationRadius: film.radius,
      halationColour: film.colour,
    });
  });

  it('changes only the slider moved once ours is set', () => {
    const own = effects({ ownHalation: true, halationAmount: 6, halationRadius: 90, halationColour: 0.05 });

    expect(withHalation(own, film, 'radius', 240)).toEqual({
      ownHalation: true,
      halationAmount: 6,
      halationRadius: 240,
      halationColour: 0.05,
    });
  });

  it('works with Film off, from nothing', () => {
    expect(withHalation(effects(), null, 'amount', 12)).toEqual({
      ownHalation: true,
      halationAmount: 12,
      halationRadius: rest.radius,
      halationColour: rest.colour,
    });
  });

  it('is not set at all when Film is off and every slider is back at rest, so a film chosen later keeps its own', () => {
    const own = effects({ ownHalation: true, halationAmount: 12 });

    expect(withHalation(own, null, 'amount', rest.amount)).toEqual(withoutHalation());
    expect(withoutHalation().ownHalation).toBe(false);
  });

  it("stays set at the film's own values with a film: ours then stands in for it unchanged", () => {
    expect(withHalation(effects(), film, 'amount', film.amount).ownHalation).toBe(true);
  });
});
