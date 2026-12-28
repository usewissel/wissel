import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { manifestSchema } from '@wissel/sdk/schemas';
import { describe, expect, it } from 'vitest';

import { checkPlugin } from './check';
import { archiveFiles, folderFiles } from './plugin-files';

const APP_VERSION = '0.1.0';

const manifest = {
  id: 'example.archive',
  version: '1.2.0',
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
const german = { name: 'Internet-Archiv' };

const encoder = new TextEncoder();

/**
 * The files of a plugin that passes the check, with `changes` made to them: a file to put in place, as JSON unless
 * it is text or bytes, or `undefined` to take one away.
 */
function pluginFiles(changes: Record<string, unknown> = {}) {
  const files: Record<string, unknown> = {
    'manifest.json': manifest,
    'plugin.js': 'export default {};',
    'icon.png': 'icon',
    'locales/en.json': english,
    'locales/de.json': german,
    ...changes,
  };

  return archiveFiles(
    new Map(
      Object.entries(files)
        .filter(([, content]) => content !== undefined)
        .map(([path, content]) => [path, bytesOf(content)])
    )
  );
}

function bytesOf(content: unknown): Uint8Array {
  if (content instanceof Uint8Array) {
    return content;
  }

  return encoder.encode(typeof content === 'string' ? content : JSON.stringify(content));
}

function invalid(...problems: unknown[]) {
  return { ok: false, refusal: { kind: 'invalid', problems } };
}

describe('checkPlugin', () => {
  it('passes a plugin, with its manifest as parsed and its locale files by language, a partial one included', async () => {
    expect(await checkPlugin(pluginFiles(), APP_VERSION)).toEqual({
      ok: true,
      plugin: {
        manifest: manifestSchema.parse(manifest),
        locales: new Map([
          ['en', english],
          ['de', german],
        ]),
      },
    });
  });

  it('refuses a plugin without a manifest', async () => {
    expect(await checkPlugin(pluginFiles({ 'manifest.json': undefined }), APP_VERSION)).toEqual(
      invalid({ file: 'manifest.json', path: null, message: 'There is nothing at this path' })
    );
  });

  it('refuses a manifest that is not UTF-8 text', async () => {
    const check = await checkPlugin(pluginFiles({ 'manifest.json': new Uint8Array([0x7b, 0xff, 0x7d]) }), APP_VERSION);

    expect(check).toEqual(invalid({ file: 'manifest.json', path: null, message: 'The file is not UTF-8 text' }));
  });

  it('refuses a manifest that is not JSON', async () => {
    expect(await checkPlugin(pluginFiles({ 'manifest.json': '{"id":' }), APP_VERSION)).toEqual(
      invalid({ file: 'manifest.json', path: null, message: expect.stringMatching(/^The file is not valid JSON: /) })
    );
  });

  it('refuses a plugin built for another version of Wissel before checking the rest of its manifest', async () => {
    const later = { ...manifest, apiVersion: '^0.2.0', keyOfALaterVersion: true };

    expect(await checkPlugin(pluginFiles({ 'manifest.json': later }), APP_VERSION)).toEqual({
      ok: false,
      refusal: { kind: 'incompatible', apiVersion: '^0.2.0', appVersion: APP_VERSION },
    });
  });

  it('refuses a manifest that does not pass its schema, telling where each issue is', async () => {
    const wrong = { ...manifest, apiVersion: '0.1', permissions: { sites: ['Archive.org'] } };

    expect(await checkPlugin(pluginFiles({ 'manifest.json': wrong }), APP_VERSION)).toMatchObject(
      invalid({ file: 'manifest.json', path: 'apiVersion' }, { file: 'manifest.json', path: 'permissions.sites.0' })
    );
  });

  it('tells every missing file at once', async () => {
    const files = pluginFiles({ 'plugin.js': undefined, 'icon.png': undefined, 'locales/en.json': undefined });

    expect(await checkPlugin(files, APP_VERSION)).toEqual(
      invalid(
        { file: 'plugin.js', path: null, message: 'There is nothing at this path' },
        { file: 'icon.png', path: null, message: 'There is nothing at this path' },
        { file: 'locales/en.json', path: null, message: 'There is no locale file for the default language' }
      )
    );
  });

  it.each(['icon.svg', 'assets/Icon.PNG'])('passes the icon %j', async (icon) => {
    const check = await checkPlugin(
      pluginFiles({ 'manifest.json': { ...manifest, icon }, [icon]: 'icon' }),
      APP_VERSION
    );

    expect(check.ok).toBe(true);
  });

  it('refuses an icon that is neither a PNG nor an SVG file', async () => {
    const files = pluginFiles({ 'manifest.json': { ...manifest, icon: 'icon.gif' }, 'icon.gif': 'icon' });

    expect(await checkPlugin(files, APP_VERSION)).toEqual(
      invalid({ file: 'icon.gif', path: null, message: 'The icon is neither a PNG nor an SVG file, by its extension' })
    );
  });

  it('refuses a plugin without the folder of its locale files', async () => {
    const files = pluginFiles({ 'manifest.json': { ...manifest, locales: 'texts' } });

    expect(await checkPlugin(files, APP_VERSION)).toEqual(
      invalid({ file: 'texts', path: null, message: 'There is nothing at this path' })
    );
  });

  it.each(['en_US.json', 'EN.json', 'readme.md', 'de.json.bak'])('refuses a locale file named %j', async (name) => {
    expect(await checkPlugin(pluginFiles({ [`locales/${name}`]: german }), APP_VERSION)).toEqual(
      invalid({
        file: `locales/${name}`,
        path: null,
        message: 'A locale file is named by its language tag in canonical case, such as pt-BR.json',
      })
    );
  });

  it.each([
    [{ name: '' }, 'name'],
    [{ settings: { quality: 'Quality' } }, 'settings'],
  ])('refuses the locale file %j, which does not pass its schema', async (texts, path) => {
    expect(await checkPlugin(pluginFiles({ 'locales/de.json': texts }), APP_VERSION)).toMatchObject(
      invalid({ file: 'locales/de.json', path })
    );
  });

  it('refuses a locale file that is not JSON', async () => {
    expect(await checkPlugin(pluginFiles({ 'locales/de.json': 'name: Archiv' }), APP_VERSION)).toEqual(
      invalid({ file: 'locales/de.json', path: null, message: expect.stringMatching(/^The file is not valid JSON: /) })
    );
  });

  it('refuses a default language without every text the manifest refers to', async () => {
    const settings = [{ key: 'subtitles', type: 'toggle', label: '%settings.subtitles%', default: true }];
    const files = pluginFiles({
      'manifest.json': { ...manifest, settings },
      'locales/en.json': { name: 'Internet Archive' },
    });

    expect(await checkPlugin(files, APP_VERSION)).toEqual(
      invalid(
        {
          file: 'locales/en.json',
          path: 'description',
          message: 'Has no text for %description%, which the manifest refers to',
        },
        {
          file: 'locales/en.json',
          path: 'settings.subtitles',
          message: 'Has no text for %settings.subtitles%, which the manifest refers to',
        }
      )
    );
  });

  it("refuses another language's texts that the default language's do not back", async () => {
    const files = pluginFiles({
      'locales/en.json': { ...english, 'files.count': 'Files: {count}' },
      'locales/de.json': { ...german, 'files.count': 'Dateien: {anzahl}', 'picker.titel': 'Was speichern' },
    });

    expect(await checkPlugin(files, APP_VERSION)).toEqual(
      invalid(
        {
          file: 'locales/de.json',
          path: 'files.count',
          message: "Has the placeholder {anzahl}, which the default language's text does not have",
        },
        {
          file: 'locales/de.json',
          path: 'picker.titel',
          message: 'The default language has no text under this key',
        }
      )
    );
  });

  it('passes a plugin from a folder whose locale files sit next to a hidden file, as Finder leaves one', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'wissel-check-'));

    try {
      await mkdir(join(folder, 'locales'));
      await writeFile(join(folder, 'manifest.json'), JSON.stringify(manifest));
      await writeFile(join(folder, 'plugin.js'), 'export default {};');
      await writeFile(join(folder, 'icon.png'), 'icon');
      await writeFile(join(folder, 'locales', 'en.json'), JSON.stringify(english));
      await writeFile(join(folder, 'locales', '.DS_Store'), '');

      expect(await checkPlugin(folderFiles(folder), APP_VERSION)).toMatchObject({ ok: true });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
