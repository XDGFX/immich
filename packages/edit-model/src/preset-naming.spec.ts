import { describe, expect, it } from 'vitest';
import { defaultPart, type Parts } from './edit.js';
import type { PresetParts } from './preset.js';
import {
  nameForSave,
  PRESET_NAME_SCHEME_WEIGHTS,
  PRESET_NAME_SCHEMES,
  presetDescription,
  presetName,
  presetNameCandidates,
  presetNameScheme,
  presetTraits,
  seededRandom,
  type PresetNameScheme,
} from './preset-naming.js';
import { STOCKS } from './stocks.js';

const film = (stock: string | null, changes: Partial<Parts['film']> = {}) => ({
  film: { ...defaultPart('film'), stock, ...changes },
});
const light = (changes: Partial<Parts['light']>) => ({ light: { ...defaultPart('light'), ...changes } });
const colour = (changes: Partial<Parts['colour']>) => ({ colour: { ...defaultPart('colour'), ...changes } });
const grade = (changes: Partial<Parts['grade']>) => ({ grade: { ...defaultPart('grade'), ...changes } });

// Warm and soft, through Portra 400.
const warmSoftPortra: PresetParts = {
  ...film('portra400'),
  ...light({ temperature: 8000, highlights: -30, shadows: 25 }),
};

/** The first seed whose name comes from `scheme`. */
const seedFor = (scheme: PresetNameScheme) => {
  for (let seed = 0; ; seed++) {
    if (presetNameScheme(seededRandom(seed)) === scheme) {
      return seed;
    }
  }
};

const nameWith = (parts: PresetParts, seed: string | number, taken: Iterable<string> = []) =>
  presetName(parts, { taken, random: seededRandom(seed) });

describe('preset traits', () => {
  it('reads a black-and-white stock as black and white, whatever the colour', () => {
    expect(presetTraits({ ...film('trix400'), ...colour({ vibrance: 40 }) }).colour).toBe('black and white');
  });

  it('reads a temperature above as shot as warm and below as cool', () => {
    expect(presetTraits(light({ temperature: 8000 })).colour).toBe('warm');
    expect(presetTraits(light({ temperature: 5000 })).colour).toBe('cool');
  });

  it('reads extra halation as glow', () => {
    expect(presetTraits(film('portra400', { halation: 2 })).light).toBe('glow');
  });

  it('reads different shadow and highlight grades as a split', () => {
    expect(presetTraits(grade({ shadowsWarmth: -30, highlightsWarmth: 30 })).colour).toBe('split');
  });

  it('ignores a switched-off part and a part it does not know', () => {
    const parts = { ...light({ temperature: 8000, enabled: false }), curves: { points: [1, 2] } } as PresetParts;
    expect(presetTraits(parts)).toEqual({ colour: 'neutral', light: 'plain' });
  });
});

describe('preset names', () => {
  it('picks schemes as often as their weights say', () => {
    const counts = Object.fromEntries(PRESET_NAME_SCHEMES.map((scheme) => [scheme, 0])) as Record<
      PresetNameScheme,
      number
    >;
    const runs = 4000;
    const candidates = PRESET_NAME_SCHEMES.map(
      (scheme) => [scheme, presetNameCandidates(warmSoftPortra, scheme)] as const,
    );
    for (let seed = 0; seed < runs; seed++) {
      const name = nameWith(warmSoftPortra, seed);
      const schemes = candidates.filter(([, names]) => names.includes(name)).map(([scheme]) => scheme);
      expect(schemes).toHaveLength(1);
      counts[schemes[0]]++;
    }
    for (const scheme of PRESET_NAME_SCHEMES) {
      expect(counts[scheme] / runs).toBeCloseTo(PRESET_NAME_SCHEME_WEIGHTS[scheme], 1);
    }
    const byWeight = [...PRESET_NAME_SCHEMES].sort(
      (a, b) => PRESET_NAME_SCHEME_WEIGHTS[b] - PRESET_NAME_SCHEME_WEIGHTS[a],
    );
    const byCount = [...PRESET_NAME_SCHEMES].sort((a, b) => counts[b] - counts[a]);
    expect(byCount).toEqual(byWeight);
    expect(byWeight[0]).toBe('paint');
    expect(byWeight.at(-1)).toBe('pun');
  });

  it('gives the same name for the same seed', () => {
    expect(nameWith(warmSoftPortra, 'abc')).toBe(nameWith(warmSoftPortra, 'abc'));
  });

  it('puts the film name after the words', () => {
    const name = nameWith(warmSoftPortra, seedFor('paint'));
    expect(name.endsWith(` ${STOCKS.portra400.name}`)).toBe(true);
    expect(name.length).toBeGreaterThan(STOCKS.portra400.name.length + 1);
  });

  it('leaves the film name out when the film is off', () => {
    const parts = { ...warmSoftPortra, ...film('portra400', { enabled: false }) };
    for (let seed = 0; seed < 50; seed++) {
      expect(nameWith(parts, seed)).not.toContain('Portra');
    }
  });

  it('names the film once in a pun', () => {
    const name = nameWith(warmSoftPortra, seedFor('pun'));
    expect(presetNameCandidates(warmSoftPortra, 'pun')).toContain(name);
    expect(name.match(/Portra/g)).toHaveLength(1);
  });

  it('takes the next name in the scheme when the first is taken, ignoring case', () => {
    const seed = seedFor('paint');
    const first = nameWith(warmSoftPortra, seed);
    const paint = presetNameCandidates(warmSoftPortra, 'paint');
    const next = paint[(paint.indexOf(first) + 1) % paint.length];
    expect(nameWith(warmSoftPortra, seed, [first.toUpperCase()])).toBe(next);
  });

  it('falls back to a generated pair once the scheme is used up', () => {
    const seed = seedFor('paint');
    const paint = presetNameCandidates(warmSoftPortra, 'paint');
    const pair = presetNameCandidates(warmSoftPortra, 'pair');
    expect(pair).toContain(nameWith(warmSoftPortra, seed, paint));
  });

  it('adds a numeral only when the pairs are used up too', () => {
    const seed = seedFor('paint');
    const first = nameWith(warmSoftPortra, seed);
    const taken = [...presetNameCandidates(warmSoftPortra, 'paint'), ...presetNameCandidates(warmSoftPortra, 'pair')];
    expect(nameWith(warmSoftPortra, seed, taken)).toBe(`${first} II`);
    expect(nameWith(warmSoftPortra, seed, [...taken, `${first} II`])).toBe(`${first} III`);
  });
});

describe('the name a save stores', () => {
  const random = seededRandom(1);

  it('generates a name for a new preset', () => {
    expect(nameForSave({ parts: warmSoftPortra, taken: [], random: seededRandom(1) })).toEqual({
      name: nameWith(warmSoftPortra, 1),
      nameTyped: false,
    });
  });

  it('keeps a generated name when the parts change', () => {
    const existing = { name: 'Honey on Toast Portra 400', nameTyped: false };
    expect(nameForSave({ existing, parts: { ...film('trix400') }, taken: [], random })).toEqual(existing);
  });

  it('keeps a typed name, trimmed', () => {
    expect(nameForSave({ typed: '  Beach  ', parts: warmSoftPortra, taken: [], random })).toEqual({
      name: 'Beach',
      nameTyped: true,
    });
    const existing = { name: 'Beach', nameTyped: true };
    expect(nameForSave({ existing, typed: null, parts: film('trix400'), taken: [], random })).toEqual(existing);
  });

  it('lets a typed name replace an existing one, and ignores a blank one', () => {
    const existing = { name: 'Honey on Toast Portra 400', nameTyped: false };
    expect(nameForSave({ existing, typed: 'Beach', parts: warmSoftPortra, taken: [], random })).toEqual({
      name: 'Beach',
      nameTyped: true,
    });
    expect(nameForSave({ existing, typed: '  ', parts: warmSoftPortra, taken: [], random })).toEqual(existing);
  });
});

describe('preset descriptions', () => {
  it('names the film first, then what each control does', () => {
    const parts = {
      ...film('portra400'),
      ...light({ temperature: 7600, exposure: 0.6, shadows: 30 }),
      ...grade({ shadowsWarmth: 30 }),
    };
    expect(presetDescription(parts)).toBe(`${STOCKS.portra400.name}; warmer, brighter, open shadows, amber shadows`);
  });

  it('describes only what a partial preset sets', () => {
    expect(presetDescription(light({ shadows: 40 }))).toBe('open shadows');
  });

  it('leaves a switched-off film out', () => {
    expect(presetDescription({ ...film('portra400', { enabled: false }), ...light({ shadows: 40 }) })).toBe(
      'open shadows',
    );
  });
});
