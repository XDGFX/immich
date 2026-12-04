// PROTOTYPE, throwaway (XDGFX/immich#17): presets name themselves. A name is the light the settings
// evoke ("Overcast", "Golden hour", "Hard light") plus the film it runs through, so it says what the
// preset looks like and what it's built on without anyone thinking one up. A preset that sets only a
// few controls is named for what it does to them ("Open shadows", "Amber split").
//
// Pure: takes the values a preset sets (absolute, as stored) and returns words. Nothing here knows
// about the editor's state.

type Values = Record<string, number>;

export type PresetWords = {
  /** The look, e.g. "Overcast". */
  mood: string;
  /** Plain-words list of what the preset changes, for a tooltip or the save dialog. */
  detail: string[];
};

const v = (s: Values, k: string) => s[k] ?? 0;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

// Hue words for grades, by the hue wheel's degrees.
const HUES: [number, string][] = [
  [15, 'Rose'],
  [45, 'Amber'],
  [70, 'Gold'],
  [150, 'Olive'],
  [210, 'Teal'],
  [250, 'Blue'],
  [300, 'Violet'],
  [345, 'Magenta'],
  [360, 'Rose'],
];
const hueWord = (h: number) => HUES.find(([max]) => ((h % 360) + 360) % 360 <= max)![1];

// Moods for a whole look, each with a test that scores how strongly the settings say it (0 = not at
// all). The strongest wins. Order breaks ties, so the more specific moods come first.
const MOODS: { word: string; score: (s: Values) => number }[] = [
  { word: 'Neon', score: (s) => (v(s, 'temp') <= -15 && v(s, 'halation') >= 40 ? clamp01(v(s, 'halation') / 60) : 0) },
  {
    word: 'Golden hour',
    score: (s) => (v(s, 'temp') >= 10 && v(s, 'contrast') <= 0 ? clamp01(v(s, 'temp') / 25) * 0.9 : 0),
  },
  { word: 'Blue hour', score: (s) => (v(s, 'temp') <= -15 ? clamp01(-v(s, 'temp') / 35) * 0.8 : 0) },
  {
    word: 'Hard light',
    score: (s) => (v(s, 'contrast') >= 25 ? clamp01((v(s, 'contrast') - v(s, 'blacks')) / 60) : 0),
  },
  {
    word: 'Overcast',
    score: (s) =>
      v(s, 'highlights') <= -20 && v(s, 'shadows') >= 10 && v(s, 'contrast') <= 0
        ? clamp01((v(s, 'shadows') - v(s, 'highlights')) / 70)
        : 0,
  },
  {
    word: 'Bright day',
    score: (s) =>
      v(s, 'vibrance') + v(s, 'saturation') >= 15 ? clamp01((v(s, 'vibrance') + v(s, 'saturation')) / 30) : 0,
  },
  { word: 'Faded', score: (s) => (v(s, 'saturation') <= -20 ? clamp01(-v(s, 'saturation') / 50) : 0) },
  { word: 'High key', score: (s) => (v(s, 'exposure') >= 0.5 ? clamp01(v(s, 'exposure') / 1.5) : 0) },
  { word: 'Low key', score: (s) => (v(s, 'exposure') <= -0.5 ? clamp01(-v(s, 'exposure') / 1.5) : 0) },
  { word: 'Gritty', score: (s) => (v(s, 'grain') >= 40 ? clamp01(v(s, 'grain') / 70) * 0.7 : 0) },
];

// What a single control's move reads as, for the detail list and for naming a partial preset.
const MOVES: { key: string; up: string; down: string; scale: number }[] = [
  { key: 'exposure', up: 'brighter', down: 'darker', scale: 1 },
  { key: 'contrast', up: 'more contrast', down: 'softer contrast', scale: 30 },
  { key: 'highlights', up: 'brighter highlights', down: 'held highlights', scale: 30 },
  { key: 'shadows', up: 'open shadows', down: 'deep shadows', scale: 30 },
  { key: 'whites', up: 'brighter whites', down: 'dimmer whites', scale: 30 },
  { key: 'blacks', up: 'lifted blacks', down: 'inky blacks', scale: 20 },
  { key: 'temp', up: 'warm', down: 'cool', scale: 20 },
  { key: 'tint', up: 'magenta tint', down: 'green tint', scale: 20 },
  { key: 'vibrance', up: 'vivid', down: 'muted', scale: 20 },
  { key: 'saturation', up: 'saturated', down: 'desaturated', scale: 20 },
  { key: 'grain', up: 'grain', down: 'grain', scale: 40 },
  { key: 'halation', up: 'halation', down: 'halation', scale: 40 },
  { key: 'vignette', up: 'vignette', down: 'vignette', scale: 30 },
];

const sentence = (s: string) => s[0].toUpperCase() + s.slice(1);

function gradeWords(s: Values): string | null {
  const sh = v(s, 'gradeShadowAmt');
  const hi = v(s, 'gradeHighAmt');
  if (sh < 5 && hi < 5) {
    return null;
  }
  const a = sh >= 5 ? hueWord(v(s, 'gradeShadowHue')) : null;
  const b = hi >= 5 ? hueWord(v(s, 'gradeHighHue')) : null;
  if (a && b && a !== b) {
    return `${a} and ${b.toLowerCase()} split`;
  }
  return `${a ?? b} grade`;
}

function details(s: Values): string[] {
  const out = MOVES.filter((m) => Math.abs(v(s, m.key)) / m.scale >= 0.4).map((m) => (v(s, m.key) > 0 ? m.up : m.down));
  const g = gradeWords(s);
  return g ? [...out, g.toLowerCase()] : out;
}

/** Words for a preset from the values it sets. `partial` presets are named for what they touch. */
export function describePreset(set: Values, partial = false): PresetWords {
  const detail = details(set);
  if (partial) {
    const strongest = [...MOVES]
      .filter((m) => Math.abs(v(set, m.key)) > 0)
      .sort((x, y) => Math.abs(v(set, y.key)) / y.scale - Math.abs(v(set, x.key)) / x.scale)[0];
    const grade = gradeWords(set);
    const mood = strongest ? sentence(v(set, strongest.key) > 0 ? strongest.up : strongest.down) : (grade ?? 'Touch');
    return { mood: grade && !strongest ? grade : mood, detail };
  }
  const best = MOODS.map((m) => ({ word: m.word, s: m.score(set) })).reduce((a, b) => (b.s > a.s ? b : a), {
    word: 'Plain',
    s: 0,
  });
  return { mood: best.word, detail };
}

const NUMERALS = ['', ' II', ' III', ' IV', ' V'];

/** Makes `name` unique among `taken` by adding a numeral, the way a second roll of the same film would be. */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  return NUMERALS.map((n) => name + n).find((n) => !used.has(n)) ?? `${name} ${used.size + 1}`;
}
