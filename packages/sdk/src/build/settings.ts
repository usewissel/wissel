import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type * as z from 'zod';

import type { SettingDefinition, SettingsDefinition, SettingText } from '../plugin/settings.js';
import { textKeys, translationProblems } from '../rules/texts.js';
import { localeFileSchema, localeTagSchema } from '../schemas/manifest/locale.js';
import type { LocaleFile } from '../schemas/manifest/locale.js';
import { manifestSchema } from '../schemas/manifest/manifest.js';
import { settingsSchema } from '../schemas/manifest/settings.js';
import type { Setting } from '../schemas/manifest/settings.js';

const MANIFEST = 'manifest.json';

/** The texts of a plugin's settings by language, each under the key the manifest refers to it by. */
type Texts = Map<string, Record<string, string>>;

/**
 * Writes `settings`, described with `defineSettings`, into the plugin built in `folder`: the manifest's `settings`,
 * each text referred to by a key of its own (`settings.<key>.label`, `settings.<key>.description` and
 * `settings.<key>.options.<value>`), and the texts into the locale files by language, a file made for a language the
 * folder has none of, the other texts of a file kept. A text given as a string is in the manifest's default language.
 * The folder is the plugin as the host loads it, its manifest and locale files copied there by the plugin's build, so
 * none of the plugin's sources is written. The manifest and the locale files that come of it are checked as the host
 * checks them when it installs the plugin, the other languages' files it writes against the default language's, and
 * every problem found throws at once, with nothing written.
 */
export async function writeSettings(settings: SettingsDefinition, folder: string): Promise<void> {
  const manifestFile = join(folder, MANIFEST);
  const read = JSON.parse(await readFile(manifestFile, 'utf8')) as Record<string, unknown>;
  const withoutSettings = manifestSchema.safeParse({ ...read, settings: [] });

  if (!withoutSettings.success) {
    throw problemsIn(folder, issueProblems(MANIFEST, withoutSettings.error));
  }

  const { defaultLocale, locales } = withoutSettings.data;
  const { texts, problems, add } = collectTexts(defaultLocale);
  const declared = Object.entries(settings).map(([key, setting]) => manifestSetting(key, setting, add));
  const manifest = { ...read, settings: declared };
  const parsed = manifestSchema.safeParse(manifest);

  if (!parsed.success) {
    throw problemsIn(folder, [...problems, ...issueProblems(MANIFEST, parsed.error)]);
  }

  const files = new Map<string, Record<string, unknown>>();
  const translations = new Map<string, LocaleFile>();
  let defaults: LocaleFile | undefined;

  for (const locale of new Set([defaultLocale, ...texts.keys()])) {
    const path = `${locales}/${locale}.json`;
    const merged = { ...(await readTexts(join(folder, path))), ...texts.get(locale) };
    const checked = localeFileSchema.safeParse(merged);

    if (!checked.success) {
      problems.push(...issueProblems(path, checked.error));
    } else if (locale === defaultLocale) {
      defaults = checked.data;
    } else {
      translations.set(path, checked.data);
    }

    if (locale === defaultLocale) {
      const missing = textKeys(parsed.data).filter((key) => !Object.hasOwn(merged, key));

      problems.push(...missing.map((key) => `${path}: there is no text ${key}, which the manifest refers to`));
    }

    files.set(path, merged);
  }

  if (defaults) {
    for (const [path, translation] of translations) {
      const unbacked = translationProblems(defaults, translation);

      problems.push(...unbacked.map(({ key, message }) => `${path} › ${key}: ${message}`));
    }
  }

  if (problems.length > 0) {
    throw problemsIn(folder, problems);
  }

  await writeFile(manifestFile, json(manifest));
  await mkdir(join(folder, locales), { recursive: true });

  for (const [path, merged] of files) {
    await writeFile(join(folder, path), json(merged));
  }
}

/**
 * The manifest's `settings` that `settings`, described with `defineSettings`, come to once `writeSettings` has written
 * them into the built plugin, each text referred to by the key it is written under. A plugin's tests give them to
 * `createTestContext` in its manifest, which then declares the plugin's settings without the plugin being built.
 * Throws if they are not settings the host takes.
 */
export function manifestSettings(settings: SettingsDefinition): Setting[] {
  return settingsSchema.parse(
    Object.entries(settings).map(([key, setting]) => manifestSetting(key, setting, () => undefined))
  );
}

/**
 * The field of the manifest's settings that `setting` under `key` describes, each of its texts given to `refer` and
 * replaced by the reference it is given under.
 */
function manifestSetting(
  key: string,
  setting: SettingDefinition,
  refer: (ref: string, text: SettingText) => void
): Record<string, unknown> {
  const reference = (name: string, text: SettingText) => {
    const ref = `%settings.${key}.${name}%`;

    refer(ref, text);

    return ref;
  };
  const { label, description, type, ...field } = setting;

  return {
    key,
    type,
    label: reference('label', label),
    ...(description !== undefined && { description: reference('description', description) }),
    ...field,
    ...(setting.type === 'choice' && {
      options: setting.options.map((option) => ({
        value: option.value,
        label: reference(`options.${option.value}`, option.label),
      })),
    }),
  };
}

/**
 * Collects texts by language with `add`, each under the key of the reference it is added for, a string in
 * `defaultLocale`; a text without the default language, and a language that is not a tag in its canonical case, are
 * collected as problems.
 */
function collectTexts(defaultLocale: string) {
  const texts: Texts = new Map();
  const problems: string[] = [];

  function add(ref: string, text: SettingText): void {
    const key = ref.slice(1, -1);
    const byLocale = typeof text === 'string' ? { [defaultLocale]: text } : text;

    if (!Object.hasOwn(byLocale, defaultLocale)) {
      problems.push(`${key} has no text in ${defaultLocale}, the plugin's default language`);
    }

    for (const [locale, value] of Object.entries(byLocale)) {
      if (localeTagSchema.safeParse(locale).success) {
        texts.set(locale, { ...texts.get(locale), [key]: value });
      } else {
        problems.push(`${key} has a text in ${locale}, which is not a language tag in its canonical case, such as pt-BR`);
      }
    }
  }

  return { texts, problems, add };
}

/** The texts of the locale file `file`, or none if there is no such file yet. */
async function readTexts(file: string): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return {};
    }

    throw error;
  }
}

function issueProblems(file: string, error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.map(String).join('.');

    return `${file}${path ? ` › ${path}` : ''}: ${issue.message}`;
  });
}

function problemsIn(folder: string, problems: readonly string[]): Error {
  return new Error(`The settings could not be written into ${folder}:\n${problems.map((p) => `- ${p}`).join('\n')}`);
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
