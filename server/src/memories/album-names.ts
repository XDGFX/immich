/** What the apps call an album nobody named, in each of their languages, and names given by phones. */
const DEFAULT_NAMES = [
  'untitled',
  'untitled album',
  'unnamed album',
  'new album',
  'album',
  'photos',
  'pictures',
  'images',
  'camera',
  'camera roll',
  'recents',
  'screenshots',
  'downloads',
  'dcim',
  'favourites',
  'favorites',
  'başlıksız',
  'be pavadinimo',
  'bez naslova',
  'bez nosaukuma',
  'bez názvu',
  'bez tytułu',
  'brez naslova',
  'fără nume',
  'gan teideal',
  'izengabea',
  'không tên',
  'naamloos',
  'namnlös',
  'navnløst',
  'nimetön',
  'névtelen',
  'pa titull',
  'pealkirjata',
  'sans titre',
  'sem título',
  'sen titolo',
  'sen título',
  'sense títol',
  'senza titolo',
  'sin título',
  'tak berjudul',
  'uden titel',
  'unbenannt',
  'unbenennt',
  'walang pamagat',
  'ótitlað',
  'χωρίς τίτλο',
  'без заглавие',
  'без названия',
  'без назви',
  'без назвы',
  'без наслова',
  'ללא כותרת',
  'بدون اسم',
  'بدون عنوان',
  'शीर्षकहीन',
  'शीर्षकेतर',
  'শিরোনামহীন',
  'தலைப்பிடப்படாத',
  'ಶೀರ್ಷಿಕೆರಹಿತ',
  'പേരില്ലാത്തത്',
  'ไม่มีชื่อ',
  'უსახელო',
  'タイトルなし',
  '未命名',
  '제목 없음',
];
/** Words that say when or where, but not what. A name of these and places alone is a trip. */
const TRIP_WORDS = new Set(
  [
    'a an the in at to of on and from for our my by',
    'trip roadtrip road travel travels holiday holidays vacation vacations getaway break visit visiting family',
    'day days night nights weekend week weeks one two three four five six seven eight nine ten',
    'spring summer autumn fall winter january february march april may june july august september october november',
    'december uk usa us',
  ].flatMap((words) => words.split(' ')),
);
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DAY = String.raw`\d{1,2}(?:st|nd|rd|th)?`;
const DAYS = String.raw`${DAY}(?:\s*(?:-|–|to|and|&)\s*${DAY})?`;

const EDITIONS = [
  /#\s*\d+/g,
  /\b(?:vol(?:ume)?|no|edition)\b\.?\s*(?:\d+|[ivxl]+)\b/gi,
  /\b\d+(?:st|nd|rd|th)\b(?:\s+edition\b)?/gi,
  /\s(?!XL$)[IVXL]{2,}$/g,
];

export type AlbumName = {
  /** the name without its year */
  title: string;
  /** the name without its year and edition number, for a card of several years */
  seriesTitle: string;
  /** the same for every edition of an event */
  key: string;
};

const normalise = (name: string) =>
  name
    .normalize('NFKD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replaceAll(/['’‘]/g, '')
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^the /, '');

const defaultNames = new Set(DEFAULT_NAMES.map((name) => normalise(name)));

const tidy = (name: string) =>
  name
    .replaceAll(/\(\s*\)|\[\s*\]/g, ' ')
    .replaceAll(/[\s_]+/g, ' ')
    .replaceAll(/^[\s\-–—:,|/·.]+|[\s\-–—:,|/·]+$/g, '')
    .replace(/\s(?:in|of|from)$/i, '');

/** Only years the photos were taken in, as "Class of 2005" is a name. */
const withoutDates = (name: string, years: number[]) => {
  const long = `(?:${years.join('|')})`;
  const short = `(?:${years.map((year) => String(year).slice(2)).join('|')})`;
  const patterns = [
    String.raw`\b${long}[-–./_](?:\d{4}|\d{1,2}(?:[-./_]\d{1,2})?)\b`,
    String.raw`\b\d{4}[-–/]${long}\b`,
    String.raw`\b\d{1,2}[-./]\d{1,2}[-./](?:${long}|${short})\b`,
    String.raw`\b(?:${DAYS}\s+(?:of\s+)?)?${MONTH},?\s+${long}\b`,
    String.raw`\b${MONTH}\s+${DAYS},?\s+${long}\b`,
    String.raw`\b${long}\b`,
    String.raw`['’‘]${short}\b`,
    String.raw`\s${short}$`,
  ];
  let title = name.trim().replaceAll('_', ' ');
  for (const pattern of patterns) {
    title = title.replaceAll(new RegExp(pattern, 'gi'), ' ');
  }
  return tidy(title);
};

/** Undefined when an album's name doesn't say what happened: a default name, a date, or only a place or a trip. */
export const readAlbumName = (name: string, years: number[], places: string[]): AlbumName | undefined => {
  const title = withoutDates(name, years);
  const words = normalise(title).split(' ');
  const placeWords = new Set(places.flatMap((place) => normalise(place).split(' ')));
  const isTelling = words.some(
    (word) =>
      /\p{L}/u.test(word) && !/^\d+(?:st|nd|rd|th)$/.test(word) && !TRIP_WORDS.has(word) && !placeWords.has(word),
  );
  if (!isTelling || defaultNames.has(normalise(title.replace(/[\s(]*\d+\)?$/, '')))) {
    return;
  }

  let seriesTitle = title;
  for (const edition of EDITIONS) {
    seriesTitle = seriesTitle.replaceAll(edition, ' ');
  }
  seriesTitle = tidy(seriesTitle);
  if (!/\p{L}/u.test(seriesTitle)) {
    seriesTitle = title;
  }
  return { title, seriesTitle, key: normalise(seriesTitle) };
};
