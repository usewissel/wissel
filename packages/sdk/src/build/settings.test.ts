import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { defineSettings } from '../plugin/settings.js';
import type { SettingsDefinition } from '../plugin/settings.js';
import { textKeys } from '../rules/texts.js';
import { manifestSchema } from '../schemas/manifest/manifest.js';
import { createTestContext } from '../testing/test-context.js';

import { manifestSettings, writeSettings } from './settings.js';

const manifest = {
  id: 'example.archive',
  version: '1.0.0',
  apiVersion: '^0.1.0',
  main: 'plugin.js',
  icon: 'icon.png',
  locales: 'locales',
  defaultLocale: 'en',
  name: '%name%',
  description: '%description%',
  matches: ['https://archive.org/details/*'],
  permissions: { sites: ['archive.org'] },
};

const english = { name: 'Internet Archive', description: 'Saves what archive.org holds' };

const german = { name: 'Internet-Archiv', description: 'Speichert, was archive.org bewahrt' };

const settings = defineSettings({
  quality: {
    type: 'choice',
    label: { en: 'Preferred quality', de: 'Bevorzugte Qualität', ru: 'Качество' },
    options: [
      { value: 'best', label: 'Best available' },
      { value: 'audio', label: { en: 'Audio only', ru: 'Только звук' } },
    ],
    default: 'best',
  },
  limit: {
    type: 'number',
    label: 'Files at most',
    description: { en: 'From 1 to 30', ru: 'От 1 до 30' },
    min: 1,
    max: 30,
    integer: true,
    default: 5,
  },
  metadata: { type: 'toggle', label: 'Write metadata', default: true },
});

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wissel-settings-'));
  await mkdir(join(folder, 'locales'));
  await writeJson('manifest.json', manifest);
  await writeJson('locales/en.json', english);
  await writeJson('locales/de.json', german);
});

afterEach(() => rm(folder, { recursive: true, force: true }));

function writeJson(path: string, value: unknown): Promise<void> {
  return writeFile(join(folder, path), JSON.stringify(value));
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(join(folder, path), 'utf8'));
}

/** The text of every file the plugin's build left in the folder, by path. */
async function files(): Promise<Record<string, string>> {
  const paths = ['manifest.json', 'locales/en.json', 'locales/de.json'];

  return Object.fromEntries(await Promise.all(paths.map(async (path) => [path, await readFile(join(folder, path), 'utf8')])));
}

describe('writeSettings', () => {
  it("writes the settings into the manifest, each text under a key of its own in its language's locale file", async () => {
    await writeSettings(settings, folder);

    expect(await readJson('manifest.json')).toEqual({
      ...manifest,
      settings: [
        {
          key: 'quality',
          type: 'choice',
          label: '%settings.quality.label%',
          options: [
            { value: 'best', label: '%settings.quality.options.best%' },
            { value: 'audio', label: '%settings.quality.options.audio%' },
          ],
          default: 'best',
        },
        {
          key: 'limit',
          type: 'number',
          label: '%settings.limit.label%',
          description: '%settings.limit.description%',
          min: 1,
          max: 30,
          integer: true,
          default: 5,
        },
        { key: 'metadata', type: 'toggle', label: '%settings.metadata.label%', default: true },
      ],
    });
    expect(await readJson('locales/en.json')).toEqual({
      ...english,
      'settings.quality.label': 'Preferred quality',
      'settings.quality.options.best': 'Best available',
      'settings.quality.options.audio': 'Audio only',
      'settings.limit.label': 'Files at most',
      'settings.limit.description': 'From 1 to 30',
      'settings.metadata.label': 'Write metadata',
    });
    expect(await readJson('locales/de.json')).toEqual({ ...german, 'settings.quality.label': 'Bevorzugte Qualität' });
    expect(await readJson('locales/ru.json')).toEqual({
      'settings.quality.label': 'Качество',
      'settings.quality.options.audio': 'Только звук',
      'settings.limit.description': 'От 1 до 30',
    });
  });

  it('leaves a manifest and locale files that pass the host check', async () => {
    await writeSettings(settings, folder);

    const written = manifestSchema.parse(await readJson('manifest.json'));
    const texts = (await readJson('locales/en.json')) as Record<string, string>;

    expect(textKeys(written).filter((key) => !Object.hasOwn(texts, key))).toEqual([]);
  });

  it('writes the same files when it runs again', async () => {
    await writeSettings(settings, folder);

    const first = await files();

    await writeSettings(settings, folder);

    expect(await files()).toEqual(first);
  });

  it.each<[string, SettingsDefinition, RegExp]>([
    [
      'a text without the default language',
      { quality: { type: 'toggle', label: { ru: 'Качество' }, default: true } },
      /- settings\.quality\.label has no text in en, the plugin's default language/,
    ],
    [
      'a text in a language that is not a tag in its canonical case',
      { quality: { type: 'toggle', label: { en: 'Quality', 'EN-us': 'Quality' }, default: true } },
      /- settings\.quality\.label has a text in EN-us, which is not a language tag/,
    ],
    [
      'an empty text',
      { quality: { type: 'toggle', label: '', default: true } },
      /- locales\/en\.json › settings\.quality\.label: /,
    ],
    [
      'a key the host does not take',
      { Quality: { type: 'toggle', label: 'Quality', default: true } },
      /- manifest\.json › settings\.0\.key: /,
    ],
    [
      "a choice whose default is not among its options",
      { quality: { type: 'choice', label: 'Quality', options: [{ value: 'best', label: 'Best' }], default: 'worst' } },
      /- manifest\.json › settings\.0\.default: The default is not one of the options/,
    ],
    [
      'an option whose value cannot stand in a key',
      { quality: { type: 'choice', label: 'Quality', options: [{ value: 'a b', label: 'A b' }], default: 'a b' } },
      /- manifest\.json › settings\.0\.options\.0\.value: /,
    ],
  ])('refuses %s, writing nothing', async (_case, refused, problem) => {
    const before = await files();

    await expect(writeSettings(refused, folder)).rejects.toThrow(problem);
    expect(await files()).toEqual(before);
  });

  it('refuses a default locale file without a text the manifest refers to, writing nothing', async () => {
    await writeJson('locales/en.json', { name: english.name });

    const before = await files();

    await expect(writeSettings(settings, folder)).rejects.toThrow(
      /- locales\/en\.json: there is no text description, which the manifest refers to/
    );
    expect(await files()).toEqual(before);
  });

  it("refuses a locale file it writes that holds a text the default language's does not back, writing nothing", async () => {
    const russian = { 'picker.title': 'Что сохранить из {title}' };

    await writeJson('locales/ru.json', russian);

    const before = await files();

    await expect(writeSettings(settings, folder)).rejects.toThrow(
      /- locales\/ru\.json › picker\.title: The default language has no text under this key/
    );
    expect(await files()).toEqual(before);
    expect(await readJson('locales/ru.json')).toEqual(russian);
  });

  it('refuses a manifest that does not pass the check without settings', async () => {
    await writeJson('manifest.json', { ...manifest, defaultLocale: undefined });

    const refusal = writeSettings(settings, folder);

    await expect(refusal).rejects.toThrow(`The settings could not be written into ${folder}:\n`);
    await expect(refusal).rejects.toThrow('- manifest.json › defaultLocale: ');
  });
});

describe('manifestSettings', () => {
  it('gives the settings writeSettings writes into the manifest of the built plugin', async () => {
    await writeSettings(settings, folder);

    expect(manifestSettings(settings)).toEqual(manifestSchema.parse(await readJson('manifest.json')).settings);
  });

  it("makes a manifest a plugin's tests make a stand-in context with, its settings declared without a build", async () => {
    const test = createTestContext({
      manifest: { ...manifest, settings: manifestSettings(settings) },
      settings: { metadata: false },
    });

    await expect(test.ctx.settings.get()).resolves.toEqual({ quality: 'best', limit: 5, metadata: false });
  });

  it('throws for settings the host does not take', () => {
    expect(() =>
      manifestSettings({
        quality: { type: 'choice', label: 'Quality', options: [{ value: 'best', label: 'Best' }], default: 'worst' },
      })
    ).toThrow('The default is not one of the options');
  });
});
