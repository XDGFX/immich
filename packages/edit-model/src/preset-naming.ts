// Presets name themselves: words for the look the settings make, then the film they run through
// ("Honey on Toast Portra 400"). Pure, with the random source injected, so a seed gives one name.
import type { PresetParts } from './preset.js';
import { STOCKS, type Stock } from './stocks.js';

/** A random number in [0, 1). */
export type Random = () => number;

/** A small deterministic random source: mulberry32 seeded by an FNV-1a hash of the seed. */
export const seededRandom = (seed: string | number): Random => {
  let state = 0x81_1c_9d_c5;
  for (const char of String(seed)) {
    state = Math.imul(state ^ char.codePointAt(0)!, 0x01_00_01_93);
  }
  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

export const COLOUR_TRAITS = ['warm', 'cool', 'black and white', 'split', 'vivid', 'muted', 'neutral'] as const;
export type ColourTrait = (typeof COLOUR_TRAITS)[number];
export const LIGHT_TRAITS = ['soft', 'hard', 'glow', 'gritty', 'bright', 'dark', 'plain'] as const;
export type LightTrait = (typeof LIGHT_TRAITS)[number];

// ---- reading the parts ------------------------------------------------------------------------

const AS_SHOT_KELVIN = 6504;

/** A part's fields, or null when the preset leaves it out or switches it off. */
const fieldsOf = (parts: PresetParts, name: string): Record<string, unknown> | null => {
  const part = (parts as Record<string, unknown>)[name];
  if (!part || typeof part !== 'object') {
    return null;
  }
  const fields = part as Record<string, unknown>;
  return fields.enabled === false ? null : fields;
};

const numberOf = (fields: Record<string, unknown> | null, key: string, fallback = 0) => {
  const value = fields?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
};

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** The film the preset renders through, when it sets one and it is in the catalogue. */
const filmOf = (parts: PresetParts): Stock | null => {
  const film = fieldsOf(parts, 'film');
  const stock = film?.stock;
  return typeof stock === 'string' ? (STOCKS[stock] ?? null) : null;
};

type Hue = 'rose' | 'amber' | 'gold' | 'olive' | 'teal' | 'blue' | 'violet' | 'magenta';

// Warmth runs blue (−) to amber (+), tint green (−) to magenta (+): the hue is the angle between them.
const HUE_SECTORS: [number, Hue][] = [
  [-157.5, 'blue'],
  [-112.5, 'teal'],
  [-67.5, 'olive'],
  [-22.5, 'gold'],
  [22.5, 'amber'],
  [67.5, 'rose'],
  [112.5, 'magenta'],
  [157.5, 'violet'],
  [180, 'blue'],
];

const GRADE_ZONES = ['shadows', 'midtones', 'highlights'] as const;
type GradeZone = (typeof GRADE_ZONES)[number];
const GRADE_MIN = 10;

/** A grade zone's hue, or null when its colour is too faint to name. */
const zoneHue = (grade: Record<string, unknown> | null, zone: GradeZone): Hue | null => {
  const warmth = numberOf(grade, `${zone}Warmth`);
  const tint = numberOf(grade, `${zone}Tint`);
  if (Math.hypot(warmth, tint) < GRADE_MIN) {
    return null;
  }
  const angle = (Math.atan2(tint, warmth) * 180) / Math.PI;
  return HUE_SECTORS.find(([max]) => angle <= max)![1];
};

type Look = { colour: ColourTrait; light: LightTrait; split: [Hue, Hue] | null };

const look = (parts: PresetParts): Look => {
  const light = fieldsOf(parts, 'light');
  const colour = fieldsOf(parts, 'colour');
  const grade = fieldsOf(parts, 'grade');
  const grain = fieldsOf(parts, 'grain');
  const film = fieldsOf(parts, 'film');
  const stock = filmOf(parts);

  const kelvin = numberOf(light, 'temperature', AS_SHOT_KELVIN) - AS_SHOT_KELVIN;
  const gradeWarmth = GRADE_ZONES.reduce((sum, zone) => sum + numberOf(grade, `${zone}Warmth`), 0) / 3;
  const warmth = kelvin / 1500 + gradeWarmth / 50;
  const chroma = numberOf(colour, 'vibrance') + numberOf(colour, 'saturation');
  const exposure = numberOf(light, 'exposure');
  const contrast = numberOf(light, 'contrast');
  const highlights = numberOf(light, 'highlights');
  const shadows = numberOf(light, 'shadows');
  const blacks = numberOf(light, 'blacks');
  const grainAmount = numberOf(grain, 'amount');
  const filmGrain = film && stock ? numberOf(film, 'grain', 100) : 100;
  const halation = film && stock ? numberOf(film, 'halation') : 0;

  const shadowHue = zoneHue(grade, 'shadows');
  const highlightHue = zoneHue(grade, 'highlights');
  const split: [Hue, Hue] | null =
    shadowHue && highlightHue && shadowHue !== highlightHue ? [shadowHue, highlightHue] : null;

  const blackAndWhite = stock?.kind === 'black-and-white' || numberOf(colour, 'saturation') <= -100;
  const colourTrait: ColourTrait = blackAndWhite
    ? 'black and white'
    : split
      ? 'split'
      : chroma >= 18
        ? 'vivid'
        : chroma <= -20
          ? 'muted'
          : warmth >= 1 / 3
            ? 'warm'
            : warmth <= -1 / 3
              ? 'cool'
              : 'neutral';

  // Each light trait scores how strongly the settings say it; the strongest over 0.15 wins, and the
  // order breaks ties.
  const scores: [LightTrait, number][] = [
    ['glow', halation >= 0.5 ? clamp01(halation / 1.5) : 0],
    [
      'gritty',
      Math.max(
        grainAmount >= 35 ? clamp01(grainAmount / 60) : 0,
        filmGrain >= 160 ? clamp01((filmGrain - 100) / 100) : 0,
      ),
    ],
    ['hard', contrast >= 15 || blacks <= -15 ? clamp01((contrast - blacks) / 60) : 0],
    [
      'soft',
      highlights <= -10 || shadows >= 10 || contrast <= -10 ? clamp01((shadows - highlights - contrast) / 70) : 0,
    ],
    ['bright', exposure >= 0.4 ? clamp01(exposure / 1.2) : 0],
    ['dark', exposure <= -0.4 ? clamp01(-exposure / 1.2) : 0],
  ];
  const strongest = scores.filter(([, score]) => score > 0.15).sort((a, b) => b[1] - a[1])[0];

  return { colour: colourTrait, light: strongest?.[0] ?? 'plain', split };
};

/** What colour the look is, and what its light is doing. */
export const presetTraits = (parts: PresetParts): { colour: ColourTrait; light: LightTrait } => {
  const { colour, light } = look(parts);
  return { colour, light };
};

// ---- the schemes ------------------------------------------------------------------------------

/** How often each scheme names a new preset. */
export const PRESET_NAME_SCHEME_WEIGHTS = { paint: 0.4, pair: 0.3, place: 0.2, pun: 0.1 } as const;
export type PresetNameScheme = keyof typeof PRESET_NAME_SCHEME_WEIGHTS;
export const PRESET_NAME_SCHEMES = Object.keys(PRESET_NAME_SCHEME_WEIGHTS) as PresetNameScheme[];

export const presetNameScheme = (random: Random): PresetNameScheme => {
  let roll = random();
  for (const scheme of PRESET_NAME_SCHEMES) {
    roll -= PRESET_NAME_SCHEME_WEIGHTS[scheme];
    if (roll < 0) {
      return scheme;
    }
  }
  return PRESET_NAME_SCHEMES.at(-1)!;
};

const HUE_THING: Record<Hue, string> = {
  rose: 'Rosewater',
  amber: 'Marmalade',
  gold: 'Mustard',
  olive: 'Gumleaf',
  teal: 'Seaglass',
  blue: 'Cornflower',
  violet: 'Jacaranda',
  magenta: 'Bougainvillea',
};

const PAINT: Record<string, string[]> = {
  'warm-soft': ['Honey on Toast', 'Sunday Arvo', 'Apricot Jam', 'Biscuit Tin', 'Peach Fuzz', 'Late Lunch'],
  'warm-hard': ['Red Dirt', 'Terracotta', 'Rust Bucket', 'Brick Kiln'],
  'warm-glow': ['Candle Wax', 'Lamp Glow', 'Embers'],
  'warm-gritty': ['Sandpaper', 'Gravel Rash', 'Dusty Road'],
  warm: ['Toffee Apple', 'Copper Pot', 'Marmalade', 'Caramel Slice'],
  'cool-soft': ['Sea Fog', 'Wet Pavement', 'Dove Grey', 'Morning Frost'],
  'cool-glow': ['Night Bus', 'Servo at 2am', 'Neon Noodle', 'Last Tram'],
  'cool-hard': ['Cold Snap', 'Steel Wool', 'Ice Bucket'],
  cool: ['Harbour Blue', 'Gum Shadow', 'Slate Roof'],
  'black and white-hard': ['Coal Scuttle', 'Wet Slate', 'Liquorice', 'Ink Blot'],
  'black and white-soft': ['Pewter', 'Silver Spoon', 'Pencil Shavings', 'Fog Horn'],
  'black and white-gritty': ['Pencil Lead', 'Iron Filings', 'Static'],
  'black and white-dark': ['Blackout Blind', 'Coal Mine', 'Cellar Door'],
  'black and white': ['Newsprint', 'Chalk and Cheese', 'Salt and Pepper'],
  vivid: ['Fruit Salad', 'Boiled Lolly', 'Lorikeet', 'Paddle Pop'],
  muted: ['Old Postcard', 'Weak Tea', 'Faded Denim', 'Op-Shop Find', 'Dusty Shelf'],
  'neutral-bright': ['Bleached Bones', 'Sunscreen', 'Whitewash', 'Salt Flat'],
  'neutral-dark': ['After Hours', 'Cellar Door', 'Blackout'],
  'neutral-soft': ['Linen Cupboard', 'Oat Milk', 'Cotton Wool'],
  neutral: ['House White', 'Plain Toast', 'Weeknight'],
};

const PLACES: Record<string, string[]> = {
  warm: ['Broome', 'Byron', 'Alice Springs', 'Noosa', 'Kalgoorlie', 'Margaret River'],
  cool: ['Hobart', 'Katoomba', 'Ballarat', 'Cradle Mountain', 'Albany'],
  neutral: ['Canberra', 'Adelaide', 'Geelong', 'Toowoomba'],
  'black and white': ['Flinders Lane', 'Fremantle', 'Port Arthur', 'Hosier Lane'],
  vivid: ['the Daintree', 'Cairns', 'Rottnest', 'the Reef'],
  muted: ['Broken Hill', 'Silverton', 'Hill End', 'Beechworth'],
  glow: ['Kings Cross', 'Chinatown', 'the Valley', 'Northbridge'],
};

const TIMES: Record<LightTrait, string[]> = {
  soft: ['at Dusk', 'Late Arvo', 'after Rain', 'in Winter'],
  hard: ['at Noon', 'in January', 'Midday'],
  glow: ['at 2am', 'after Dark', 'Last Train'],
  gritty: ['in a Dust Storm', 'on Old Stock', 'in the Wet'],
  bright: ['at Ten', 'in Summer', 'Morning'],
  dark: ['at Midnight', 'by Torchlight', 'Blackout'],
  plain: ['on a Tuesday', 'Midweek', 'Mid-morning'],
};

/** Puns by stock id, chosen first by the look's light or colour, then any. */
const PUNS: Record<string, Partial<Record<ColourTrait | LightTrait | 'any', string[]>>> = {
  portra400: { warm: ['Portra Wine', 'Import Portra'], any: ['Portra-bello', 'Portra-it Mode'] },
  ektar100: { any: ['Ektar Nectar', 'Hektar of Sun'] },
  gold200: { warm: ['Gold Rush', 'Gold Coast'], any: ["Fool's Gold", 'Pot of Gold'] },
  superia200: { any: ['Superia Complex', 'Superia Inferior'] },
  superia400: { any: ['Superia Complex', 'Superia Inferior'] },
  velvia50: { any: ['Velvia Underground', 'Crushed Velvia'] },
  provia100f: { any: ['Divine Provia-dence', 'Provia-sional'] },
  kodachrome25: { muted: ['Kodachrome Home'], any: ['Mama Kodachrome', 'Kodachrome Dome'] },
  kodachrome64: { muted: ['Kodachrome Home'], any: ['Mama Kodachrome', 'Kodachrome Dome'] },
  kodachrome200: { muted: ['Kodachrome Home'], any: ['Mama Kodachrome', 'Kodachrome Dome'] },
  trix400: { hard: ['Tri-X and Treats', 'Bag of Tri-X'], any: ['Tri-X of the Light', 'Hat Tri-X'] },
  hp5plus400: { any: ['HP Sauce', 'HP Sauce Light'] },
  acros100: { any: ['Acros the Universe', 'Acros the Ditch'] },
  delta3200: { any: ['Delta Blues', 'Delta Force'] },
  cinestill800t: { glow: ['CineStill Life', 'CineStill Awake'], any: ['CineStill Dreaming'] },
  vision250d: { any: ['Tunnel Vision', 'Double Vision'] },
  vision500t: { any: ['Tunnel Vision', 'Double Vision'] },
  instaxmini: { any: ['Instax Return', 'Instax Haven'] },
  instaxwide: { any: ['Instax Return', 'Instax Haven'] },
  lomochromepurple: { any: ['Purple Patch', 'Purple Prose'] },
};

const ADJECTIVES: Record<Exclude<ColourTrait, 'split'>, string[]> = {
  warm: ['Honey', 'Toffee', 'Apricot', 'Copper', 'Caramel', 'Marmalade'],
  cool: ['Slate', 'Harbour', 'Denim', 'Steel', 'Glacier', 'Gumleaf'],
  neutral: ['Linen', 'Oat', 'Pebble', 'Chalk', 'Driftwood'],
  'black and white': ['Charcoal', 'Graphite', 'Silver', 'Ink', 'Pewter'],
  vivid: ['Sherbet', 'Mango', 'Lorikeet', 'Lolly'],
  muted: ['Dusty', 'Faded', 'Weathered', 'Sun-bleached'],
};

const NOUNS: Record<LightTrait, string[]> = {
  soft: ['Haze', 'Hush', 'Afternoon', 'Drift', 'Whisper'],
  hard: ['Edge', 'Snap', 'Glare', 'Noon'],
  glow: ['Glow', 'Halo', 'Lantern', 'Neon'],
  gritty: ['Grit', 'Gravel', 'Static', 'Sand'],
  bright: ['Morning', 'Daylight', 'Bloom'],
  dark: ['Midnight', 'Shadow', 'Cellar'],
  plain: ['Day', 'Hour', 'Light'],
};

const COOL_HUES = new Set<Hue>(['teal', 'blue', 'violet', 'olive']);

const paintWords = ({ colour, light, split }: Look) =>
  split
    ? [`${HUE_THING[split[0]]} and ${HUE_THING[split[1]]}`, `${HUE_THING[split[1]]} and ${HUE_THING[split[0]]}`]
    : [...(PAINT[`${colour}-${light}`] ?? []), ...(PAINT[colour] ?? PAINT.neutral)];

const placeWords = ({ colour, light, split }: Look) => {
  const places = light === 'glow' ? PLACES.glow : PLACES[split ? (COOL_HUES.has(split[0]) ? 'cool' : 'warm') : colour];
  const times = TIMES[light];
  const words: string[] = [];
  for (let index = 0; index < places.length * times.length; index++) {
    const place = places[index % places.length];
    words.push(`${place[0].toUpperCase()}${place.slice(1)} ${times[Math.floor(index / places.length)]}`);
  }
  return words;
};

const pairWords = ({ colour, light, split }: Look) => {
  const adjectives = split ? split.map((hue) => HUE_THING[hue]) : ADJECTIVES[colour as Exclude<ColourTrait, 'split'>];
  const nouns = NOUNS[light];
  return nouns.flatMap((noun, i) => adjectives.map((_, j) => `${adjectives[(i + j) % adjectives.length]} ${noun}`));
};

/** The film's own word for a pun: its name without the maker, first word. */
const filmWord = (stock: Stock) => {
  const name =
    stock.maker && stock.name.startsWith(`${stock.maker} `) ? stock.name.slice(stock.maker.length + 1) : stock.name;
  return name.split(' ')[0];
};

const punWords = (traits: Look, stock: Stock | null) => {
  const pairs = pairWords(traits);
  if (!stock) {
    return pairs;
  }
  const puns = PUNS[stock.id] ?? {};
  const word = filmWord(stock);
  return [
    ...[traits.light, traits.colour, 'any' as const].flatMap((key) => puns[key] ?? []),
    ...NOUNS[traits.light].map((noun) => `${word} ${noun}`),
  ];
};

/**
 * A scheme's names for these parts, in order, each with the film's name after the words. A pun
 * already names the film, so pun names have no film after them.
 */
export const presetNameCandidates = (parts: PresetParts, scheme: PresetNameScheme): string[] => {
  const traits = look(parts);
  const stock = filmOf(parts);
  if (scheme === 'pun' && stock) {
    return [...new Set(punWords(traits, stock))];
  }
  const words = { paint: paintWords, pair: pairWords, place: placeWords, pun: pairWords }[scheme](traits);
  return [...new Set(words.map((name) => (stock ? `${name} ${stock.name}` : name)))];
};

const NUMERALS = ['II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const numeral = (n: number) => NUMERALS[n] ?? String(n + 2);

/**
 * A new name for a preset: a scheme picked by weight, a name from it, and on a clash with `taken`
 * (ignoring case) the scheme's next name, then a generated pair, then a numeral.
 */
export const presetName = (
  parts: PresetParts,
  { taken, random }: { taken: Iterable<string>; random: Random },
): string => {
  const used = new Set([...taken].map((name) => name.toLowerCase()));
  const free = (name: string) => !used.has(name.toLowerCase());
  const candidates = presetNameCandidates(parts, presetNameScheme(random));
  const start = Math.floor(random() * candidates.length);
  const rotated = [...candidates.slice(start), ...candidates.slice(0, start)];
  const name = rotated.find(free) ?? presetNameCandidates(parts, 'pair').find(free);
  if (name) {
    return name;
  }
  for (let n = 0; ; n++) {
    const numbered = `${rotated[0]} ${numeral(n)}`;
    if (free(numbered)) {
      return numbered;
    }
  }
};

/**
 * The name a save stores: a typed name always wins; otherwise a preset keeps the name it was first
 * saved with; otherwise a new one is generated.
 */
export const nameForSave = ({
  existing,
  typed,
  parts,
  taken,
  random,
}: {
  existing?: { name: string; nameTyped: boolean };
  typed?: string | null;
  parts: PresetParts;
  taken: Iterable<string>;
  random: Random;
}): { name: string; nameTyped: boolean } => {
  const trimmed = typed?.trim();
  if (trimmed) {
    return { name: trimmed, nameTyped: true };
  }
  if (existing) {
    return { name: existing.name, nameTyped: existing.nameTyped };
  }
  return { name: presetName(parts, { taken, random }), nameTyped: false };
};

// ---- the description --------------------------------------------------------------------------

type Move = { part: string; key: string; up: string; down: string; scale: number; origin?: number };

// What one control's move reads as; a move under 0.4 of its scale is too small to mention.
const MOVES: Move[] = [
  { part: 'light', key: 'temperature', up: 'warmer', down: 'cooler', scale: 1000, origin: AS_SHOT_KELVIN },
  { part: 'light', key: 'tint', up: 'magenta tint', down: 'green tint', scale: 20 },
  { part: 'light', key: 'exposure', up: 'brighter', down: 'darker', scale: 1 },
  { part: 'light', key: 'contrast', up: 'more contrast', down: 'softer contrast', scale: 30 },
  { part: 'light', key: 'highlights', up: 'brighter highlights', down: 'held highlights', scale: 30 },
  { part: 'light', key: 'shadows', up: 'open shadows', down: 'deep shadows', scale: 30 },
  { part: 'light', key: 'whites', up: 'brighter whites', down: 'dimmer whites', scale: 30 },
  { part: 'light', key: 'blacks', up: 'lifted blacks', down: 'inky blacks', scale: 20 },
  { part: 'colour', key: 'vibrance', up: 'vivid', down: 'muted', scale: 20 },
  { part: 'film', key: 'strength', up: 'stronger film', down: 'gentler film', scale: 100, origin: 100 },
  { part: 'film', key: 'grain', up: 'more film grain', down: 'less film grain', scale: 100, origin: 100 },
  { part: 'film', key: 'halation', up: 'more halation', down: 'less halation', scale: 2 },
];

const moveWords = (parts: PresetParts, stock: Stock | null) =>
  MOVES.flatMap(({ part, key, up, down, scale, origin = 0 }) => {
    const fields = fieldsOf(parts, part);
    if (!fields || (part === 'film' && !stock)) {
      return [];
    }
    const change = numberOf(fields, key, origin) - origin;
    return Math.abs(change) / scale >= 0.4 ? [change > 0 ? up : down] : [];
  });

const saturationWords = (parts: PresetParts) => {
  const saturation = numberOf(fieldsOf(parts, 'colour'), 'saturation');
  if (saturation <= -100) {
    return ['black and white'];
  }
  return Math.abs(saturation) >= 8 ? [saturation > 0 ? 'saturated' : 'desaturated'] : [];
};

const gradeWords = (parts: PresetParts) => {
  const grade = fieldsOf(parts, 'grade');
  return GRADE_ZONES.flatMap((zone) => {
    const hue = zoneHue(grade, zone);
    const level = numberOf(grade, `${zone}Level`);
    return [
      ...(hue ? [`${hue} ${zone}`] : []),
      ...(Math.abs(level) >= 12 ? [`${level > 0 ? 'lifted' : 'lowered'} ${zone}`] : []),
    ];
  });
};

const grainWords = (parts: PresetParts) => {
  const amount = numberOf(fieldsOf(parts, 'grain'), 'amount');
  return amount >= 50 ? ['heavy grain'] : amount >= 15 ? ['grain'] : [];
};

const CROP_DEFAULTS: Record<string, number | boolean> = {
  top: 0,
  left: 0,
  bottom: 1,
  right: 1,
  angle: 0,
  quarterTurns: 0,
  mirror: false,
};

const cropWords = (parts: PresetParts) => {
  const crop = fieldsOf(parts, 'crop');
  const changed = crop && Object.entries(CROP_DEFAULTS).some(([key, value]) => key in crop && crop[key] !== value);
  return changed ? ['cropped'] : [];
};

const profileWords = (parts: PresetParts) => {
  const name = fieldsOf(parts, 'cameraProfile')?.name;
  return typeof name === 'string' ? [name] : [];
};

/**
 * What a preset does, in plain words: its film first, then each control it moves ("Portra 400;
 * warmer, brighter, open shadows, amber shadows"). A partial preset describes only what it sets.
 */
export const presetDescription = (parts: PresetParts): string => {
  const stock = filmOf(parts);
  const moves = [
    ...profileWords(parts),
    ...moveWords(parts, stock),
    ...saturationWords(parts),
    ...gradeWords(parts),
    ...grainWords(parts),
    ...cropWords(parts),
  ];
  return [stock?.name, moves.join(', ')].filter(Boolean).join('; ');
};
