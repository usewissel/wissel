import type { LocaleFile, Manifest } from '@wissel/sdk';
import { apiVersionAllows, localeFileSchema, manifestSchema, textKeys, translationProblems } from '@wissel/sdk/schemas';
import type * as z from 'zod';

import type { PluginFiles } from './plugin-files';
import type { Problem } from './problems';

/** A plugin that passed the host's check: its manifest, and its locale files by language. */
export interface CheckedPlugin {
  manifest: Manifest;
  locales: Map<string, LocaleFile>;
}

/**
 * Why a plugin does not pass the check: it is built for versions of Wissel that do not include this one, or something
 * in it is wrong.
 */
export type Refusal =
  { kind: 'incompatible'; apiVersion: string; appVersion: string } | { kind: 'invalid'; problems: Problem[] };

export type Check = { ok: true; plugin: CheckedPlugin } | { ok: false; refusal: Refusal };

type JsonRead = { ok: true; value: unknown } | { ok: false; problem: Problem };

type LocaleRead = { ok: true; locale: string; texts: LocaleFile } | { ok: false; problems: Problem[] };

const MANIFEST = 'manifest.json';

const ICON_TYPES = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
} as const;

const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Checks the plugin whose files are `files` for Wissel `appVersion`. The manifest's `apiVersion` must allow
 * `appVersion`, which is checked before the rest of the manifest, and the manifest must pass its schema. Then the files
 * it names must be there: its code; its icon, a PNG or an SVG file; and its locale files, each named by its language
 * and passing the locale file's schema, with the default language's holding every text the manifest refers to, and
 * the other languages' only texts the default language's backs (`translationProblems`). Every problem with those files
 * is told, not only the first.
 */
export async function checkPlugin(files: PluginFiles, appVersion: string): Promise<Check> {
  const read = await readJson(files, MANIFEST);

  if (!read.ok) {
    return invalid([read.problem]);
  }

  const apiVersion = apiVersionOf(read.value);

  if (apiVersion !== undefined && !apiVersionAllows(apiVersion, appVersion)) {
    return { ok: false, refusal: { kind: 'incompatible', apiVersion, appVersion } };
  }

  const parsed = manifestSchema.safeParse(read.value);

  if (!parsed.success) {
    return invalid(issueProblems(MANIFEST, parsed.error.issues));
  }

  const manifest = parsed.data;
  const [mainProblems, iconProblems, locales] = await Promise.all([
    fileProblems(files, manifest.main),
    fileProblems(files, manifest.icon, iconFormatProblems(manifest.icon)),
    readLocales(files, manifest),
  ]);
  const problems = [
    ...mainProblems,
    ...iconProblems,
    ...locales.problems,
    ...missingTexts(manifest, locales.texts),
    ...unbackedTranslations(manifest, locales.texts),
  ];

  if (problems.length > 0) {
    return invalid(problems);
  }

  return { ok: true, plugin: { manifest, locales: locales.texts } };
}

/** The `apiVersion` of the manifest `value` if it has one of the right form, whatever the rest of the manifest is. */
function apiVersionOf(value: unknown): string | undefined {
  const apiVersion =
    typeof value === 'object' && value !== null && 'apiVersion' in value ? value.apiVersion : undefined;
  const parsed = manifestSchema.shape.apiVersion.safeParse(apiVersion);

  return parsed.success ? parsed.data : undefined;
}

/** The problems of the file at `path`: that it is not there, or else `problems` about it. */
async function fileProblems(files: PluginFiles, path: string, problems: Problem[] = []): Promise<Problem[]> {
  const read = await files.read(path);

  return read.ok ? problems : [problem(path, read.problem)];
}

/** The content type of the icon at `path`, a PNG or an SVG file by its extension; `undefined` for any other. */
export function iconType(path: string): (typeof ICON_TYPES)[keyof typeof ICON_TYPES] | undefined {
  const lower = path.toLowerCase();
  const extension = Object.keys(ICON_TYPES).find((known) => lower.endsWith(known));

  return extension === undefined ? undefined : ICON_TYPES[extension as keyof typeof ICON_TYPES];
}

function iconFormatProblems(path: string): Problem[] {
  return iconType(path) ? [] : [problem(path, 'The icon is neither a PNG nor an SVG file, by its extension')];
}

/** The plugin's locale files by language, with the problems of those that do not pass. */
async function readLocales(
  files: PluginFiles,
  manifest: Manifest
): Promise<{ texts: Map<string, LocaleFile>; problems: Problem[] }> {
  const listed = await files.list(manifest.locales);

  if (!listed.ok) {
    return { texts: new Map(), problems: [problem(manifest.locales, listed.problem)] };
  }

  const reads = await Promise.all(listed.names.map((name) => readLocale(files, manifest.locales, name)));
  const texts = new Map<string, LocaleFile>();
  const problems: Problem[] = [];

  for (const read of reads) {
    if (read.ok) {
      texts.set(read.locale, read.texts);
    } else {
      problems.push(...read.problems);
    }
  }

  if (!listed.names.includes(`${manifest.defaultLocale}.json`)) {
    problems.push(problem(localeFilePath(manifest), 'There is no locale file for the default language'));
  }

  return { texts, problems };
}

async function readLocale(files: PluginFiles, folder: string, name: string): Promise<LocaleRead> {
  const path = `${folder}/${name}`;
  const locale = name.endsWith('.json') ? name.slice(0, -'.json'.length) : '';

  if (!manifestSchema.shape.defaultLocale.safeParse(locale).success) {
    return {
      ok: false,
      problems: [problem(path, 'A locale file is named by its language tag in canonical case, such as pt-BR.json')],
    };
  }

  const read = await readJson(files, path);

  if (!read.ok) {
    return { ok: false, problems: [read.problem] };
  }

  const parsed = localeFileSchema.safeParse(read.value);

  return parsed.success
    ? { ok: true, locale, texts: parsed.data }
    : { ok: false, problems: issueProblems(path, parsed.error.issues) };
}

/** The texts the manifest refers to that the default language's locale file, if it passed, does not hold. */
function missingTexts(manifest: Manifest, locales: ReadonlyMap<string, LocaleFile>): Problem[] {
  const texts = locales.get(manifest.defaultLocale);

  if (!texts) {
    return [];
  }

  return textKeys(manifest)
    .filter((key) => !Object.hasOwn(texts, key))
    .map((key) => ({
      file: localeFilePath(manifest),
      path: key,
      message: `Has no text for %${key}%, which the manifest refers to`,
    }));
}

/**
 * The texts of the locale files of other languages, those that passed, that the default language's file, if it passed,
 * does not back: under a key it has no text under, or with a placeholder its text under the key does not have.
 */
function unbackedTranslations(manifest: Manifest, locales: ReadonlyMap<string, LocaleFile>): Problem[] {
  const defaults = locales.get(manifest.defaultLocale);

  if (!defaults) {
    return [];
  }

  return [...locales]
    .filter(([locale]) => locale !== manifest.defaultLocale)
    .flatMap(([locale, texts]) =>
      translationProblems(defaults, texts).map(({ key, message }) => ({
        file: `${manifest.locales}/${locale}.json`,
        path: key,
        message,
      }))
    );
}

async function readJson(files: PluginFiles, path: string): Promise<JsonRead> {
  const read = await files.read(path);

  if (!read.ok) {
    return { ok: false, problem: problem(path, read.problem) };
  }

  let text: string;

  try {
    text = utf8.decode(read.bytes);
  } catch (error) {
    if (!(error instanceof TypeError)) {
      throw error;
    }

    return { ok: false, problem: problem(path, 'The file is not UTF-8 text') };
  }

  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }

    return { ok: false, problem: problem(path, `The file is not valid JSON: ${error.message}`) };
  }
}

function issueProblems(file: string, issues: z.ZodError['issues']): Problem[] {
  return issues.map((issue) => ({
    file,
    path: issue.path.length > 0 ? issue.path.map(String).join('.') : null,
    message: issue.message,
  }));
}

function localeFilePath(manifest: Manifest): string {
  return `${manifest.locales}/${manifest.defaultLocale}.json`;
}

function problem(file: string, message: string): Problem {
  return { file, path: null, message };
}

function invalid(problems: Problem[]): Check {
  return { ok: false, refusal: { kind: 'invalid', problems } };
}
