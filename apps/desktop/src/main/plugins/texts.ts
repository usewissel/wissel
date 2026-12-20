import type { CheckedPlugin } from './check';

/**
 * The language to show a plugin's texts in, for a user whose languages are `preferred`, most preferred first: the
 * first of them that one of `available` matches, compared without regard to case and with subtags dropped from the end
 * of the preferred tag, as `pt-BR` falls back to `pt`; `defaultLocale` if none matches.
 */
export function pickLocale(available: readonly string[], preferred: readonly string[], defaultLocale: string): string {
  for (const tag of preferred) {
    const subtags = tag.split('-');

    while (subtags.length > 0) {
      const candidate = subtags.join('-').toLowerCase();
      const match = available.find((locale) => locale.toLowerCase() === candidate);

      if (match) {
        return match;
      }

      subtags.pop();
    }
  }

  return defaultLocale;
}

/**
 * The text that `ref`, a reference such as `%name%`, refers to in the locale file of `locale`, or in the default
 * language's where that one has no such text; `ref` itself if neither has it.
 */
export function textFor({ manifest, locales }: CheckedPlugin, locale: string, ref: string): string {
  const key = ref.slice(1, -1);

  for (const texts of [locales.get(locale), locales.get(manifest.defaultLocale)]) {
    if (texts && Object.hasOwn(texts, key)) {
      return texts[key];
    }
  }

  return ref;
}
