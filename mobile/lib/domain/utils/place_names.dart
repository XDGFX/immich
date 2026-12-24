/// Other names people type for a place, by what the server may store. Each list is one place, and any of its names
/// may be the stored one, as the server's names change between versions.
const countryNames = [
  ['United Kingdom', 'UK', 'Great Britain', 'Britain'],
  ['United States of America', 'United States', 'USA', 'US', 'America', 'The States'],
  ['Türkiye', 'Turkey', 'Republic of Türkiye'],
  ['Netherlands', 'The Netherlands', 'Holland', 'Netherlands (Kingdom of the)'],
  ['Czech Republic', 'Czechia'],
  ['Russian Federation', 'Russia'],
  ["People's Republic of China", 'China'],
  ['South Korea', 'Korea, Republic of', 'Republic of Korea', 'Korea'],
  ['Taiwan, Province of China', 'Taiwan'],
  ['Hong Kong', 'Hong Kong SAR China'],
  ['Macao', 'Macau'],
  ['United Arab Emirates', 'UAE', 'Emirates'],
  ['New Zealand', 'NZ', 'Aotearoa'],
  ["Cote d'Ivoire", 'Ivory Coast'],
  ['Myanmar', 'Burma'],
  ['Eswatini', 'Swaziland'],
  ['Cape Verde', 'Cabo Verde'],
  ['The Republic of North Macedonia', 'North Macedonia', 'Macedonia'],
  ["Lao People's Democratic Republic", 'Laos'],
  ['Syrian Arab Republic', 'Syria'],
  ['Islamic Republic of Iran', 'Iran'],
  ['United Republic of Tanzania', 'Tanzania'],
  ['Moldova, Republic of', 'Moldova'],
  ['Micronesia, Federated States of', 'Micronesia'],
  ['Brunei Darussalam', 'Brunei'],
  ['Holy See (Vatican City State)', 'Vatican City', 'The Vatican', 'Vatican'],
  ['State of Palestine', 'Palestine'],
  ['Republic of The Gambia', 'The Gambia', 'Gambia'],
  ['Democratic Republic of the Congo', 'DR Congo', 'DRC'],
  ['Republic of the Congo', 'Congo'],
  ['Falkland Islands (Malvinas)', 'Falkland Islands', 'Falklands'],
  ['Virgin Islands, U.S.', 'US Virgin Islands'],
  ['Virgin Islands, British', 'British Virgin Islands'],
  ['Timor-Leste', 'East Timor'],
  ['Reunion', 'La Réunion'],
  ['Bahamas', 'The Bahamas'],
  ['Vietnam', 'Viet Nam'],
];

const stateNames = [
  ['New South Wales', 'NSW'],
  ['Queensland', 'QLD'],
  ['Victoria', 'VIC'],
  ['Tasmania', 'TAS', 'Tassie'],
  ['South Australia', 'SA'],
  ['Western Australia', 'WA'],
  ['Northern Territory', 'NT'],
  ['Australian Capital Territory', 'ACT'],
];

const cityNames = [
  ['New York City', 'New York', 'NYC'],
  ['Florence', 'Firenze'],
  ['Rome', 'Roma'],
  ['Venice', 'Venezia'],
  ['Naples', 'Napoli'],
  ['Turin', 'Torino'],
  ['Milan', 'Milano'],
  ['Munich', 'München'],
  ['Cologne', 'Köln'],
  ['Vienna', 'Wien'],
  ['Prague', 'Praha'],
  ['Lisbon', 'Lisboa'],
  ['Seville', 'Sevilla'],
  ['Copenhagen', 'København'],
  ['Gothenburg', 'Göteborg'],
  ['Geneva', 'Genève'],
  ['Brussels', 'Bruxelles'],
  ['The Hague', 'Den Haag'],
  ['Kyiv', 'Kiev'],
  ['Mumbai', 'Bombay'],
  ['Ho Chi Minh City', 'Saigon'],
  ['Marrakesh', 'Marrakech'],
];

/// Short names that are also words. They count only when typed in capitals.
const capitalsOnly = {'us', 'sa', 'wa', 'nt', 'act', 'vic', 'tas'};

/// Names of places and people that are more often plain words. They count only with something to say which is meant.
const plainWords = {
  // Places
  'bath', 'battle', 'bar', 'bay', 'boulder', 'bright', 'corner', 'deal', 'diamond', 'eagle', 'flint', 'flora', 'hill',
  'lake', 'light', 'male', 'march', 'mobile', 'nice', 'orange', 'park', 'phoenix', 'pink', 'police', 'reading',
  'rugby', 'sandwich', 'ski', 'split', 'station', 'tours', 'ware', 'wells', 'beach', 'castle', 'bank', 'bridge',
  // People
  'art', 'bill', 'dawn', 'grant', 'mark', 'will',
};

const _marks = {
  'à': 'a', 'á': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a', 'å': 'a', 'ā': 'a', 'ă': 'a', 'ą': 'a', 'æ': 'ae', //
  'ç': 'c', 'ć': 'c', 'č': 'c', 'ď': 'd', 'đ': 'd', 'ð': 'd', //
  'è': 'e', 'é': 'e', 'ê': 'e', 'ë': 'e', 'ē': 'e', 'ė': 'e', 'ę': 'e', 'ě': 'e', 'ğ': 'g', //
  'ì': 'i', 'í': 'i', 'î': 'i', 'ï': 'i', 'ī': 'i', 'ı': 'i', 'ł': 'l', 'ľ': 'l', //
  'ñ': 'n', 'ń': 'n', 'ň': 'n', 'ò': 'o', 'ó': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o', 'ø': 'o', 'ō': 'o', 'ő': 'o', //
  'œ': 'oe', 'ř': 'r', 'ś': 's', 'š': 's', 'ş': 's', 'ș': 's', 'ß': 'ss', 'ť': 't', 'ţ': 't', 'ț': 't', 'þ': 'th', //
  'ù': 'u', 'ú': 'u', 'û': 'u', 'ü': 'u', 'ū': 'u', 'ů': 'u', 'ű': 'u', 'ý': 'y', 'ÿ': 'y', 'ź': 'z', 'ż': 'z', //
  'ž': 'z',
};

/// [text] as names are compared: lower case, no accents or punctuation, and single spaces.
String plainName(String text) {
  final plain = StringBuffer();
  for (final rune in text.toLowerCase().runes) {
    final char = String.fromCharCode(rune);
    plain.write(_marks[char] ?? char);
  }
  return plain
      .toString()
      .replaceAll(RegExp(r"[\u0300-\u036f'’‘ʻ`.]"), '')
      .replaceAll(RegExp(r'[^\p{L}\p{N}]+', unicode: true), ' ')
      .trim();
}
