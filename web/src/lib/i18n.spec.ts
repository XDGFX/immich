import en from '#i18n/en.json';
import { getClosestAvailableLocale, langs, selectKey } from '#lib/utils/i18n.ts';
import { IntlMessageFormat } from 'intl-messageformat';

/** Every message in a (nested) message file, by its dotted key. */
const messages = (tree: Record<string, unknown>, prefix = ''): [string, string][] =>
  Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [[`${prefix}${key}`, value] as [string, string]]
      : messages(value as Record<string, unknown>, `${prefix}${key}.`),
  );

describe('i18n', () => {
  describe('the English messages', () => {
    it('all parse as ICU messages, so none shows its raw text', () => {
      const broken = messages(en).filter(([, message]) => {
        try {
          // As $t parses them: svelte-i18n leaves tags as text.
          new IntlMessageFormat(message, 'en', undefined, { ignoreTag: true });
          return false;
        } catch {
          return true;
        }
      });

      expect(broken.map(([key]) => key)).toEqual([]);
    });

    it("takes a value with hyphens as a select's key with underscores", () => {
      expect(selectKey('black-and-white')).toBe('black_and_white');
      expect(new IntlMessageFormat(en.darkroom_film_kind, 'en').format({ kind: selectKey('colour-negative') })).toBe(
        'Colour negative',
      );
    });
  });

  describe('loaders', () => {
    const languageFiles = import.meta.glob<{ default: unknown }>('#i18n/*.json');
    for (const [path, load] of Object.entries(languageFiles).sort(([a], [b]) => a.localeCompare(b))) {
      const filename = path.split('/').pop()!;
      test(`${filename} should have a loader`, async () => {
        if (filename === 'package.json') {
          return;
        }

        const code = filename.replaceAll('.json', '');
        const item = langs.find((lang) => lang.code === code);
        expect(item, `${filename} has no loader`).toBeDefined();
        if (!item) {
          return;
        }

        const module: { default?: unknown } = await item.loader();
        const { default: content } = await load();
        expect(module.default, `${item.name} did not load ${filename}`).toEqual(content);
      });
    }
  });

  describe('getClosestAvailableLocale', () => {
    const allLocales = ['ar', 'bg', 'en', 'en-US', 'en-DE', 'zh-Hans', 'zh-Hans-HK'];

    it('returns undefined on mismatch', () => {
      expect(getClosestAvailableLocale([], allLocales)).toBeUndefined();
      expect(getClosestAvailableLocale(['invalid'], allLocales)).toBeUndefined();
    });

    it('returns the first matching locale', () => {
      expect(getClosestAvailableLocale(['invalid', 'ar', 'bg'], allLocales)).toBe('ar');
      expect(getClosestAvailableLocale(['bg'], allLocales)).toBe('bg');
      expect(getClosestAvailableLocale(['bg', 'invalid', 'ar'], allLocales)).toBe('bg');
    });

    it('returns the locale for a less specific match', () => {
      expect(getClosestAvailableLocale(['ar-AE'], allLocales)).toBe('ar-AE');
      expect(getClosestAvailableLocale(['ar-AE', 'en'], allLocales)).toBe('ar-AE');
      expect(getClosestAvailableLocale(['zh-Hans-HK', 'zh-Hans'], allLocales)).toBe('zh-Hans-HK');
    });

    it('ignores the locale for a more specific match', () => {
      expect(getClosestAvailableLocale(['zh'], allLocales)).toBeUndefined();
      expect(getClosestAvailableLocale(['de', 'zh', 'en-US'], allLocales)).toBe('en-US');
    });

    it('matches underscore-based stored locale codes against normalized locale lists', () => {
      const allLocales = ['de-CH', 'pt-BR', 'sr-Cyrl', 'zh-Hant'];
      expect(getClosestAvailableLocale(['de_CH'], allLocales)).toBe('de_CH');
      expect(getClosestAvailableLocale(['pt_BR'], allLocales)).toBe('pt_BR');
      expect(getClosestAvailableLocale(['sr_Cyrl'], allLocales)).toBe('sr_Cyrl');
      expect(getClosestAvailableLocale(['zh_Hant'], allLocales)).toBe('zh_Hant');
    });

    it('should handle language aliases', () => {
      const allLocales = ['zh-Hans', 'zh-Hant'];
      expect(getClosestAvailableLocale(['zh-CN'], allLocales)).toBe('zh-Hans');
      expect(getClosestAvailableLocale(['zh-HK'], allLocales)).toBe('zh-Hant');
      expect(getClosestAvailableLocale(['zh-MO'], allLocales)).toBe('zh-Hant');
      expect(getClosestAvailableLocale(['zh-SG'], allLocales)).toBe('zh-Hans');
      expect(getClosestAvailableLocale(['zh-TW'], allLocales)).toBe('zh-Hant');
    });
  });
});
