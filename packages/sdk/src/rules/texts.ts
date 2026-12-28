import type { Manifest } from '../schemas/manifest/manifest.js';

/** A placeholder in a plugin's text, which `ctx.text` fills in: a name between braces, such as `{title}`. */
export const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** A text of a locale file that the default language's file does not back: its key, and what is wrong with it. */
export interface TranslationProblem {
  key: string;
  message: string;
}

/**
 * What is wrong with `texts`, the locale file of a language other than the plugin's default, against `defaults`, the
 * default language's: a text under a key the default language has no text under, and a placeholder the default
 * language's text under the same key does not have, each told once. A translation only translates the texts of the
 * default language, so that every text the plugin asks for in any language has one in its default language.
 */
export function translationProblems(
  defaults: Readonly<Record<string, string>>,
  texts: Readonly<Record<string, string>>
): TranslationProblem[] {
  const problems: TranslationProblem[] = [];

  for (const [key, text] of Object.entries(texts)) {
    if (!Object.hasOwn(defaults, key)) {
      problems.push({ key, message: 'The default language has no text under this key' });

      continue;
    }

    const backed = placeholderNames(defaults[key]);
    const unbacked = [...placeholderNames(text)].filter((name) => !backed.has(name));

    for (const name of unbacked) {
      problems.push({ key, message: `Has the placeholder {${name}}, which the default language's text does not have` });
    }
  }

  return problems;
}

/** The names of the placeholders in `text`. */
function placeholderNames(text: string): Set<string> {
  return new Set(Array.from(text.matchAll(PLACEHOLDER), ([, name]) => name));
}

/**
 * The keys of the texts that `manifest` refers to, without their percent signs: its name and description, the label
 * and description of each setting, and the labels of the options of a choice. Each key comes once, in the order the
 * manifest first names it.
 */
export function textKeys(manifest: Manifest): string[] {
  const refs = [manifest.name, manifest.description];

  for (const setting of manifest.settings) {
    refs.push(setting.label);

    if (setting.description !== undefined) {
      refs.push(setting.description);
    }

    if (setting.type === 'choice') {
      refs.push(...setting.options.map((option) => option.label));
    }
  }

  return [...new Set(refs.map((ref) => ref.slice(1, -1)))];
}
