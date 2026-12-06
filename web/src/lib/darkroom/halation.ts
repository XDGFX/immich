// Immich fork: the Effects panel's halation. Its three values are the engine's own. Until they
// are set, a film's own halation is what renders, so with a film the sliders show the film's values
// and the first change starts from them; from then on ours stands in for the film's.
import { PART_SCHEMAS, type EffectsPart } from '@immich/edit-model';

export type Halation = { amount: number; radius: number; colour: number };

export const HALATION_KEYS = {
  amount: 'halationAmount',
  radius: 'halationRadius',
  colour: 'halationColour',
} as const satisfies Record<keyof Halation, keyof EffectsPart>;

const onStep = (value: number, { min, max, step }: { min: number; max: number; step: number }) =>
  Number(Math.min(max, Math.max(min, Math.round(value / step) * step)).toFixed(4));

/** A film's halation as the sliders can hold it: in range and on each slider's step. */
export const asSliderValues = (film: Halation): Halation => ({
  amount: onStep(film.amount, PART_SCHEMAS.effects.halationAmount),
  radius: onStep(film.radius, PART_SCHEMAS.effects.halationRadius),
  colour: onStep(film.colour, PART_SCHEMAS.effects.halationColour),
});

/** What the sliders show: ours once set, else the film's own, else nothing added. */
export const shownHalation = (effects: EffectsPart, film: Halation | null): Halation =>
  effects.ownHalation || !film
    ? { amount: effects.halationAmount, radius: effects.halationRadius, colour: effects.halationColour }
    : film;

/** The effects fields after one slider moves: the first move takes the other two from what was shown. */
export const withHalation = (
  effects: EffectsPart,
  film: Halation | null,
  key: keyof Halation,
  value: number,
): Pick<EffectsPart, 'ownHalation' | 'halationAmount' | 'halationRadius' | 'halationColour'> => {
  const next = { ...shownHalation(effects, film), [key]: value };
  const cleared = withoutHalation();
  // With no film, values back at rest are simply not set, so a film chosen later keeps its own halation.
  const atRest =
    next.amount === cleared.halationAmount &&
    next.radius === cleared.halationRadius &&
    next.colour === cleared.halationColour;
  return {
    ownHalation: film !== null || !atRest,
    halationAmount: next.amount,
    halationRadius: next.radius,
    halationColour: next.colour,
  };
};

/** The effects fields with our halation cleared: a film's own renders again. */
export const withoutHalation = () => ({
  ownHalation: PART_SCHEMAS.effects.ownHalation.default,
  halationAmount: PART_SCHEMAS.effects.halationAmount.default,
  halationRadius: PART_SCHEMAS.effects.halationRadius.default,
  halationColour: PART_SCHEMAS.effects.halationColour.default,
});
