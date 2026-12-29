import { access, chmod, mkdir, mkdtemp, readdir, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase } from '../storage';

import { loadPlugins } from './plugins';
import type { PluginIcon, Plugins, PluginsOptions, ReviewOutcome } from './plugins';
import { listPlugins } from './registry';

const ID = 'example.archive';

const manifest = {
  id: ID,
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
const german = { name: 'Internet-Archiv', description: 'Speichert, was archive.org bewahrt' };

const details = { name: english.name, description: english.description, version: '1.2.0' };

const settings = [
  {
    key: 'quality',
    type: 'choice',
    label: '%settings.quality%',
    options: [{ value: 'best', label: '%settings.quality.best%' }],
    default: 'best',
  },
  {
    key: 'metadata',
    type: 'toggle',
    label: '%settings.metadata%',
    description: '%settings.metadata.hint%',
    default: true,
  },
];

const englishSettings = {
  'settings.quality': 'Quality',
  'settings.quality.best': 'Best',
  'settings.metadata': 'Metadata',
  'settings.metadata.hint': 'Writes a JSON file beside each download',
};

const germanSettings = {
  'settings.quality': 'Qualität',
  'settings.quality.best': 'Beste',
  'settings.metadata': 'Metadaten',
};

/** Whether the tests run as root, whom the permissions of a file do not keep from reading it. */
const runAsRoot = process.getuid?.() === 0;

const unreadable = {
  details: null,
  status: {
    kind: 'invalid',
    problems: [
      { file: null, path: null, message: expect.stringMatching(/^The plugin's files could not be read: EACCES/) },
    ],
  },
};

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wissel-plugins-'));
});

afterEach(() => rm(root, { recursive: true, force: true }));

/**
 * The files of a plugin that passes the check, by their paths, with `changes` made to them: a file to put in place,
 * as JSON unless it is text, or `undefined` to take one away.
 */
function contents(changes: Record<string, unknown> = {}): Map<string, string> {
  const files: Record<string, unknown> = {
    'manifest.json': manifest,
    'plugin.js': 'export default {};',
    'icon.png': 'icon',
    'locales/en.json': english,
    'locales/de.json': german,
    ...changes,
  };

  return new Map(
    Object.entries(files)
      .filter(([, content]) => content !== undefined)
      .map(([path, content]) => [path, typeof content === 'string' ? content : JSON.stringify(content)])
  );
}

async function writeArchive(name: string, changes?: Record<string, unknown>): Promise<string> {
  const file = join(root, name);
  const entries = [...contents(changes)].map(([path, text]) => [path, strToU8(text)]);

  await writeFile(file, zipSync(Object.fromEntries(entries)));

  return file;
}

async function writeFolder(name: string, changes?: Record<string, unknown>): Promise<string> {
  const folder = join(root, name);

  for (const [path, text] of contents(changes)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }

  return folder;
}

/** A host's database and folder of plugins, and the folders it watches, with their callbacks run by the test. */
function setUp() {
  const database = openDatabase(':memory:');
  const folder = join(root, 'data', 'plugins');
  const watchers = new Map<string, () => Promise<void>>();
  const open = (options: Partial<PluginsOptions> = {}) =>
    loadPlugins({
      database,
      folder,
      appVersion: '0.1.0',
      languages: ['en-US'],
      watch(path, onChange) {
        watchers.set(path, onChange);

        return () => {
          if (watchers.get(path) === onChange) {
            watchers.delete(path);
          }
        };
      },
      ...options,
    });

  return { database, folder, watchers, open };
}

function tokenOf(outcome: ReviewOutcome): string {
  if (outcome.kind !== 'review') {
    throw new Error(`The plugin was refused: ${JSON.stringify(outcome.refusal)}`);
  }

  return outcome.review.token;
}

async function install(plugins: Plugins, review: Promise<ReviewOutcome>): Promise<void> {
  await plugins.install(tokenOf(await review));
}

function iconText(icon: PluginIcon | undefined) {
  return icon && { text: new TextDecoder().decode(icon.bytes), type: icon.type };
}

function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  );
}

describe('loadPlugins', () => {
  it('installs a plugin from an archive only once the user agrees, and keeps it from one start to the next', async () => {
    const { database, folder, open } = setUp();
    const plugins = await open();
    const outcome = await plugins.reviewArchive(await writeArchive('archive.wissel'));

    expect(outcome).toEqual({
      kind: 'review',
      review: {
        token: expect.any(String),
        id: ID,
        details,
        source: { kind: 'archive', file: 'archive.wissel' },
        replaces: null,
        permissions: { sites: [{ value: 'archive.org', added: false }], localSites: [], signIn: [], tools: [] },
      },
    });
    expect(listPlugins(database)).toEqual([]);
    expect(await exists(folder)).toBe(false);

    await plugins.install(tokenOf(outcome));

    const installed = {
      id: ID,
      source: { kind: 'archive' },
      enabled: true,
      details,
      status: { kind: 'ready' },
      hasSettings: false,
      signIn: [],
      revision: 1,
    };

    expect(plugins.list()).toEqual([installed]);
    expect(await readdir(join(folder, ID))).toHaveLength(1);
    expect((await open()).list()).toEqual([installed]);
  });

  it("shows a plugin's texts in the first of the user's languages that it has", async () => {
    const plugins = await setUp().open({ languages: ['fr-FR', 'de-AT', 'en'] });
    const outcome = await plugins.reviewArchive(await writeArchive('archive.wissel'));

    expect(outcome).toMatchObject({ review: { details: { name: german.name, description: german.description } } });
  });

  it('refuses an archive that does not pass the check, and writes nothing', async () => {
    const { database, folder, open } = setUp();
    const plugins = await open();

    expect(await plugins.reviewArchive(await writeArchive('archive.wissel', { 'icon.png': undefined }))).toEqual({
      kind: 'refused',
      refusal: {
        kind: 'invalid',
        problems: [{ file: 'icon.png', path: null, message: 'There is nothing at this path' }],
      },
    });
    expect(listPlugins(database)).toEqual([]);
    expect(await exists(folder)).toBe(false);
  });

  it('refuses an archive larger than the limit without reading it', async () => {
    const plugins = await setUp().open();
    const file = join(root, 'large.wissel');

    await writeFile(file, '');
    await truncate(file, 16 * 2 ** 20 + 1);

    expect(await plugins.reviewArchive(file)).toEqual({
      kind: 'refused',
      refusal: {
        kind: 'invalid',
        problems: [{ file: null, path: null, message: 'The archive is larger than 16 MiB' }],
      },
    });
  });

  it('updates a plugin under the same id, marking what it asks for anew and keeping one copy and its switch', async () => {
    const { database, folder, open } = setUp();
    const plugins = await open();
    const update = {
      ...manifest,
      version: '1.3.0',
      permissions: { sites: ['archive.org', 'example.com'], tools: ['ffmpeg'] },
    };

    await install(plugins, plugins.reviewArchive(await writeArchive('1.2.0.wissel')));
    await plugins.setEnabled(ID, false);

    const outcome = await plugins.reviewArchive(await writeArchive('1.3.0.wissel', { 'manifest.json': update }));

    expect(outcome).toMatchObject({
      review: {
        replaces: { version: '1.2.0', source: 'archive', older: false },
        permissions: {
          sites: [
            { value: 'archive.org', added: false },
            { value: 'example.com', added: true },
          ],
          signIn: [],
          tools: [{ value: 'ffmpeg', added: true }],
        },
      },
    });

    await plugins.install(tokenOf(outcome));

    expect(plugins.list()).toMatchObject([{ enabled: false, details: { version: '1.3.0' }, revision: 2 }]);
    expect(await readdir(join(folder, ID))).toHaveLength(1);
    expect(listPlugins(database)).toMatchObject([
      {
        version: '1.3.0',
        enabled: false,
        grantedPermissions: { sites: ['archive.org', 'example.com'], tools: ['ffmpeg'] },
      },
    ]);
  });

  it('tells whether a plugin under review takes over the sign-ins of the one installed', async () => {
    const plugins = await setUp().open();
    const signingIn = {
      'manifest.json': {
        ...manifest,
        permissions: { sites: ['archive.org'], signIn: [{ url: 'https://archive.org/account/login' }] },
      },
    };
    const folder = await writeFolder('plugin', signingIn);
    const takesOver = async (review: Promise<ReviewOutcome>) => {
      const outcome = await review;

      plugins.dismiss(tokenOf(outcome));

      return outcome.kind === 'review' && outcome.review.replaces?.signIn;
    };

    await install(plugins, plugins.reviewFolder(folder));

    expect(await takesOver(plugins.reviewInstalled(ID))).toBe(false);
    expect(await takesOver(plugins.reviewFolder(folder))).toBe(false);
    expect(await takesOver(plugins.reviewFolder(await writeFolder('another', signingIn)))).toBe(true);
    expect(await takesOver(plugins.reviewArchive(await writeArchive('plugin.wissel', signingIn)))).toBe(true);

    await install(plugins, plugins.reviewArchive(await writeArchive('plugin.wissel', signingIn)));

    expect(await takesOver(plugins.reviewArchive(await writeArchive('update.wissel', signingIn)))).toBe(true);

    await install(plugins, plugins.reviewArchive(await writeArchive('without.wissel')));

    expect(await takesOver(plugins.reviewArchive(await writeArchive('again.wissel', signingIn)))).toBe(false);
  });

  it('tells that a plugin under review is older than the one installed', async () => {
    const plugins = await setUp().open();

    await install(plugins, plugins.reviewArchive(await writeArchive('1.2.0.wissel')));

    const older = { ...manifest, version: '1.1.0' };

    expect(await plugins.reviewArchive(await writeArchive('1.1.0.wissel', { 'manifest.json': older }))).toMatchObject({
      review: { replaces: { version: '1.2.0', older: true } },
    });
  });

  it('loads a plugin from a folder and reads it again when the folder changes', async () => {
    const { watchers, open } = setUp();
    const plugins = await open();
    const folder = await writeFolder('plugin');

    await install(plugins, plugins.reviewFolder(folder));

    expect(plugins.list()).toEqual([
      {
        id: ID,
        source: { kind: 'folder', path: folder },
        enabled: true,
        details,
        status: { kind: 'ready' },
        hasSettings: false,
        signIn: [],
        revision: 1,
      },
    ]);

    await writeFile(join(folder, 'locales', 'en.json'), JSON.stringify({ ...english, name: 'Archive' }));
    await watchers.get(folder)?.();

    expect(plugins.list()).toMatchObject([{ details: { name: 'Archive' }, revision: 2 }]);
  });

  it('keeps a plugin from a folder that stops passing the check, telling why', async () => {
    const { database, watchers, open } = setUp();
    const plugins = await open();
    const folder = await writeFolder('plugin');

    await install(plugins, plugins.reviewFolder(folder));
    await writeFile(join(folder, 'manifest.json'), '{');
    await watchers.get(folder)?.();

    expect(plugins.list()).toMatchObject([
      {
        details: null,
        status: {
          kind: 'invalid',
          problems: [{ file: 'manifest.json', message: expect.stringMatching(/not valid JSON/) }],
        },
      },
    ]);
    expect(listPlugins(database)).toHaveLength(1);
  });

  it.skipIf(runAsRoot)('keeps a plugin from a folder whose files cannot be read, until they can again', async () => {
    const { database, watchers, open } = setUp();
    const plugins = await open();
    const folder = await writeFolder('plugin');

    await install(plugins, plugins.reviewFolder(folder));
    await chmod(join(folder, 'manifest.json'), 0o000);
    await watchers.get(folder)?.();

    expect(plugins.list()).toMatchObject([unreadable]);
    expect(listPlugins(database)).toHaveLength(1);

    await chmod(join(folder, 'manifest.json'), 0o644);
    await watchers.get(folder)?.();

    expect(plugins.list()).toMatchObject([{ details, status: { kind: 'ready' } }]);
  });

  it.skipIf(runAsRoot)('starts with a plugin from a folder whose files cannot be read, telling why', async () => {
    const { watchers, open } = setUp();
    const plugins = await open();
    const folder = await writeFolder('plugin');

    await install(plugins, plugins.reviewFolder(folder));
    plugins.close();
    await chmod(join(folder, 'manifest.json'), 0o000);

    expect((await open()).list()).toMatchObject([unreadable]);
    expect(watchers.has(folder)).toBe(true);
  });

  it('holds back a plugin from a folder that comes to ask for more than it was granted, until the user agrees', async () => {
    const { database, watchers, open } = setUp();
    const plugins = await open();
    const folder = await writeFolder('plugin');
    const wider = { ...manifest, permissions: { sites: ['archive.org', 'example.com'] } };

    await install(plugins, plugins.reviewFolder(folder));
    await writeFile(join(folder, 'manifest.json'), JSON.stringify(wider));
    await watchers.get(folder)?.();

    expect(plugins.list()).toMatchObject([{ details, status: { kind: 'needs-consent' } }]);

    const outcome = await plugins.reviewInstalled(ID);

    expect(outcome).toMatchObject({
      review: {
        replaces: { source: 'folder' },
        permissions: {
          sites: [
            { value: 'archive.org', added: false },
            { value: 'example.com', added: true },
          ],
        },
      },
    });

    await plugins.install(tokenOf(outcome));

    expect(plugins.list()).toMatchObject([{ status: { kind: 'ready' } }]);
    expect(listPlugins(database)[0].grantedPermissions.sites).toEqual(['archive.org', 'example.com']);
    expect(watchers.has(folder)).toBe(true);
  });

  it('refuses a plugin from a folder whose manifest comes to name another id', async () => {
    const { watchers, open } = setUp();
    const plugins = await open();
    const folder = await writeFolder('plugin');

    await install(plugins, plugins.reviewFolder(folder));
    await writeFile(join(folder, 'manifest.json'), JSON.stringify({ ...manifest, id: 'example.other' }));
    await watchers.get(folder)?.();

    expect(plugins.list()).toMatchObject([
      {
        id: ID,
        details: null,
        status: {
          kind: 'invalid',
          problems: [
            {
              file: 'manifest.json',
              path: 'id',
              message: `The plugin was installed as ${ID}, and the id of a plugin never changes`,
            },
          ],
        },
      },
    ]);
  });

  it("switches a plugin from an archive to a folder, deleting the archive's copy", async () => {
    const { folder, open } = setUp();
    const plugins = await open();
    const plugin = await writeFolder('plugin');

    await install(plugins, plugins.reviewArchive(await writeArchive('archive.wissel')));

    const outcome = await plugins.reviewFolder(plugin);

    expect(outcome).toMatchObject({ review: { replaces: { source: 'archive' } } });

    await plugins.install(tokenOf(outcome));

    expect(plugins.list()).toMatchObject([{ source: { kind: 'folder', path: plugin }, status: { kind: 'ready' } }]);
    expect(await exists(join(folder, ID))).toBe(false);
  });

  it('switches a plugin from a folder to an archive, leaving the folder as it is and no longer watching it', async () => {
    const { watchers, open } = setUp();
    const plugins = await open();
    const plugin = await writeFolder('plugin');

    await install(plugins, plugins.reviewFolder(plugin));
    await install(plugins, plugins.reviewArchive(await writeArchive('archive.wissel')));

    expect(plugins.list()).toMatchObject([{ source: { kind: 'archive' }, status: { kind: 'ready' } }]);
    expect(watchers.has(plugin)).toBe(false);
    expect(await exists(join(plugin, 'manifest.json'))).toBe(true);
  });

  it("removes a plugin with its archive's copy, and a plugin from a folder without touching the folder", async () => {
    const { database, folder, watchers, open } = setUp();
    const plugins = await open();
    const gallery = await writeFolder('gallery', { 'manifest.json': { ...manifest, id: 'example.gallery' } });

    await install(plugins, plugins.reviewArchive(await writeArchive('archive.wissel')));
    await install(plugins, plugins.reviewFolder(gallery));
    await plugins.remove(ID);
    await plugins.remove('example.gallery');

    expect(plugins.list()).toEqual([]);
    expect(listPlugins(database)).toEqual([]);
    expect(await exists(join(folder, ID))).toBe(false);
    expect(await exists(join(gallery, 'manifest.json'))).toBe(true);
    expect(watchers.size).toBe(0);
  });

  it("keeps the rows that other tables bind to a plugin's id while it is updated, and deletes them with it", async () => {
    const { database, open } = setUp();
    const plugins = await open();
    const update = { ...manifest, version: '1.3.0' };
    const bound = () =>
      database
        .prepare('SELECT plugin_id FROM bound')
        .all()
        .map((row) => row.plugin_id);

    database.exec('CREATE TABLE bound (plugin_id TEXT NOT NULL REFERENCES plugins (id) ON DELETE CASCADE) STRICT');
    await install(plugins, plugins.reviewArchive(await writeArchive('1.2.0.wissel')));
    database.prepare('INSERT INTO bound (plugin_id) VALUES (:id)').run({ id: ID });
    await install(plugins, plugins.reviewArchive(await writeArchive('1.3.0.wissel', { 'manifest.json': update })));
    await plugins.setEnabled(ID, false);

    expect(bound()).toEqual([ID]);

    await plugins.remove(ID);

    expect(bound()).toEqual([]);
  });

  it('gives a plugin removed and installed again a revision above the one it had before', async () => {
    const plugins = await setUp().open();

    await install(plugins, plugins.reviewArchive(await writeArchive('archive.wissel')));

    const [{ revision }] = plugins.list();

    await plugins.remove(ID);
    await install(plugins, plugins.reviewArchive(await writeArchive('archive.wissel')));

    expect(plugins.list()[0].revision).toBeGreaterThan(revision);
  });

  it('deletes, when it starts, what no installed plugin names in its folder', async () => {
    const { folder, open } = setUp();
    const plugins = await open();

    await install(plugins, plugins.reviewArchive(await writeArchive('archive.wissel')));

    const [copy] = await readdir(join(folder, ID));

    for (const left of ['.staging/left', 'example.other/copy', `${ID}/stale`]) {
      await mkdir(join(folder, left), { recursive: true });
      await writeFile(join(folder, left, 'manifest.json'), '{}');
    }

    await open();

    expect(await readdir(folder)).toEqual([ID]);
    expect(await readdir(join(folder, ID))).toEqual([copy]);
  });

  it('shows a plugin as incompatible once Wissel has moved past the versions it was built for', async () => {
    const { open } = setUp();
    const plugins = await open();

    await install(plugins, plugins.reviewArchive(await writeArchive('archive.wissel')));

    expect((await open({ appVersion: '0.2.0' })).list()).toMatchObject([
      { details: null, status: { kind: 'incompatible', apiVersion: '^0.1.0' } },
    ]);
  });

  it('installs only the plugin held for review', async () => {
    const plugins = await setUp().open();
    const token = tokenOf(await plugins.reviewArchive(await writeArchive('archive.wissel')));

    await expect(plugins.install('another token')).rejects.toThrow('No plugin is held for review under this token');

    plugins.dismiss(token);

    await expect(plugins.install(token)).rejects.toThrow('No plugin is held for review under this token');
    expect(plugins.list()).toEqual([]);
  });

  it('gives the icon of an installed plugin while its files pass the check', async () => {
    const { watchers, open } = setUp();
    const plugins = await open();
    const folder = await writeFolder('plugin');

    await install(plugins, plugins.reviewFolder(folder));

    expect(iconText(await plugins.icon(ID))).toEqual({ text: 'icon', type: 'image/png' });

    await writeFile(join(folder, 'manifest.json'), '{');
    await watchers.get(folder)?.();

    expect(await plugins.icon(ID)).toBeUndefined();
    expect(await plugins.icon('example.other')).toBeUndefined();
  });

  it('gives the icon of the plugin held for review, until it is let go', async () => {
    const plugins = await setUp().open();
    const svg = { 'manifest.json': { ...manifest, icon: 'icon.svg' }, 'icon.svg': '<svg/>' };
    const token = tokenOf(await plugins.reviewArchive(await writeArchive('archive.wissel', svg)));

    expect(iconText(await plugins.reviewIcon(token))).toEqual({ text: '<svg/>', type: 'image/svg+xml' });
    expect(await plugins.reviewIcon('another token')).toBeUndefined();

    plugins.dismiss(token);

    expect(await plugins.reviewIcon(token)).toBeUndefined();
  });

  it('gives the match patterns of the plugins whose files pass the check, switched on or off', async () => {
    const { watchers, open } = setUp();
    const plugins = await open();
    const folder = await writeFolder('plugin');
    const wider = {
      ...manifest,
      matches: ['https://archive.org/details/*', 'https://example.com/*'],
      permissions: { sites: ['archive.org', 'example.com'] },
    };

    await install(plugins, plugins.reviewFolder(folder));
    await plugins.setEnabled(ID, false);

    expect(plugins.patterns()).toEqual([{ id: ID, revision: 1, matches: manifest.matches }]);

    await writeFile(join(folder, 'manifest.json'), JSON.stringify(wider));
    await watchers.get(folder)?.();

    expect(plugins.list()).toMatchObject([{ status: { kind: 'needs-consent' } }]);
    expect(plugins.patterns()).toEqual([{ id: ID, revision: 2, matches: wider.matches }]);

    await writeFile(join(folder, 'manifest.json'), '{');
    await watchers.get(folder)?.();

    expect(plugins.patterns()).toEqual([]);

    await writeFile(join(folder, 'manifest.json'), JSON.stringify(manifest));

    expect((await open({ appVersion: '0.2.0' })).patterns()).toEqual([]);
  });

  it('gives a plugin to run, with its code among its files, only while it is switched on and ready', async () => {
    const { watchers, open } = setUp();
    const plugins = await open();
    const folder = await writeFolder('plugin');
    const wider = { ...manifest, permissions: { sites: ['archive.org', 'example.com'] } };

    expect(plugins.runnable(ID)).toBeUndefined();

    await install(plugins, plugins.reviewFolder(folder));

    const runnable = plugins.runnable(ID);
    const code = await runnable?.files.read('plugin.js');

    expect(runnable).toMatchObject({
      id: ID,
      revision: 1,
      source: 'folder',
      main: 'plugin.js',
      sites: ['archive.org'],
      signIn: [],
    });
    expect(code?.ok && new TextDecoder().decode(code.bytes)).toBe('export default {};');

    await plugins.setEnabled(ID, false);

    expect(plugins.runnable(ID)).toBeUndefined();

    await plugins.setEnabled(ID, true);
    await writeFile(join(folder, 'manifest.json'), JSON.stringify(wider));
    await watchers.get(folder)?.();

    expect(plugins.list()).toMatchObject([{ status: { kind: 'needs-consent' } }]);
    expect(plugins.runnable(ID)).toBeUndefined();

    await writeFile(join(folder, 'manifest.json'), '{');
    await watchers.get(folder)?.();

    expect(plugins.runnable(ID)).toBeUndefined();

    await writeFile(join(folder, 'manifest.json'), JSON.stringify(manifest));
    await watchers.get(folder)?.();

    expect(plugins.runnable(ID)).toMatchObject({ revision: 4 });
    expect((await open({ appVersion: '0.2.0' })).runnable(ID)).toBeUndefined();
  });

  it('gives the sign-in pages of a plugin to run, and of its card while its files pass the check', async () => {
    const { watchers, open } = setUp();
    const plugins = await open();
    const folder = await writeFolder('plugin', {
      'manifest.json': {
        ...manifest,
        permissions: { sites: ['archive.org'], signIn: [{ url: 'https://archive.org/account/login' }] },
      },
    });

    await install(plugins, plugins.reviewFolder(folder));

    expect(plugins.runnable(ID)).toMatchObject({ signIn: ['https://archive.org/account/login'] });
    expect(plugins.list()).toMatchObject([{ signIn: ['https://archive.org/account/login'] }]);

    await plugins.setEnabled(ID, false);

    expect(plugins.list()).toMatchObject([{ signIn: ['https://archive.org/account/login'] }]);

    await writeFile(join(folder, 'manifest.json'), '{');
    await watchers.get(folder)?.();

    expect(plugins.list()).toMatchObject([{ signIn: [] }]);
  });

  it('tells whether a plugin to run is loaded from a folder or from a copy of an archive', async () => {
    const plugins = await setUp().open();

    await install(plugins, plugins.reviewFolder(await writeFolder('plugin')));

    expect(plugins.runnable(ID)).toMatchObject({ source: 'folder' });

    await install(plugins, plugins.reviewArchive(await writeArchive('archive.wissel')));

    expect(plugins.runnable(ID)).toMatchObject({ source: 'archive' });
  });

  it("gives the settings of a plugin whose files pass the check, switched on or off, with their texts in the user's language", async () => {
    const { watchers, open } = setUp();
    const plugins = await open({ languages: ['de-DE'] });
    const withSettings = { ...manifest, settings };
    const folder = await writeFolder('plugin', {
      'manifest.json': withSettings,
      'locales/en.json': { ...english, ...englishSettings },
      'locales/de.json': { ...german, ...germanSettings },
    });
    const reread = async (changed: unknown) => {
      await writeFile(join(folder, 'manifest.json'), typeof changed === 'string' ? changed : JSON.stringify(changed));
      await watchers.get(folder)?.();
    };

    expect(plugins.settings(ID)).toBeUndefined();

    await install(plugins, plugins.reviewFolder(folder));
    await plugins.setEnabled(ID, false);

    expect(plugins.list()).toMatchObject([{ hasSettings: true }]);
    expect(plugins.settings(ID)?.settings).toEqual(settings);
    expect(plugins.settings(ID)?.text('%settings.quality%')).toBe('Qualität');
    expect(plugins.settings(ID)?.text('%settings.metadata.hint%')).toBe('Writes a JSON file beside each download');

    await reread({ ...withSettings, permissions: { sites: ['archive.org', 'example.com'] } });

    expect(plugins.list()).toMatchObject([{ status: { kind: 'needs-consent' }, hasSettings: true }]);
    expect(plugins.settings(ID)?.settings).toEqual(settings);

    await reread('{');

    expect(plugins.list()).toMatchObject([{ hasSettings: false }]);
    expect(plugins.settings(ID)).toBeUndefined();

    await reread(manifest);

    expect(plugins.list()).toMatchObject([{ status: { kind: 'ready' }, hasSettings: false }]);
    expect(plugins.settings(ID)?.settings).toEqual([]);
  });

  it("gives the texts of a plugin whose files pass the check in the user's language, over those of its default one", async () => {
    const { watchers, open } = setUp();
    const plugins = await open({ languages: ['de-DE'] });
    const folder = await writeFolder('plugin', {
      'locales/en.json': { ...english, ...englishSettings },
      'locales/de.json': { ...german, ...germanSettings },
    });

    expect(plugins.texts(ID)).toBeUndefined();

    await install(plugins, plugins.reviewFolder(folder));
    await plugins.setEnabled(ID, false);

    expect(plugins.texts(ID)).toEqual({
      locale: 'de',
      texts: { ...english, ...englishSettings, ...german, ...germanSettings },
    });
    expect((await open({ languages: ['fr-FR'] })).texts(ID)).toEqual({
      locale: 'en',
      texts: { ...english, ...englishSettings },
    });

    const watching = await open();

    await writeFile(join(folder, 'manifest.json'), '{');
    await watchers.get(folder)?.();

    expect(watching.texts(ID)).toBeUndefined();
  });

  it('tells its listeners of every change, until they stop listening', async () => {
    const plugins = await setUp().open();
    let changes = 0;
    const stop = plugins.onChange(() => {
      changes += 1;
    });

    await install(plugins, plugins.reviewArchive(await writeArchive('archive.wissel')));
    await plugins.setEnabled(ID, false);
    stop();
    await plugins.remove(ID);

    expect(changes).toBe(2);
  });
});
