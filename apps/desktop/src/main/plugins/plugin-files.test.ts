import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { archiveFiles, folderFiles } from './plugin-files';
import type { PluginFiles } from './plugin-files';

const NOTHING_THERE = 'There is nothing at this path';
const CASE_DIFFERS = 'A name on this path differs only in case from the name the plugin has';
const OUTSIDE = "The path leads outside the plugin's folder";

const encoder = new TextEncoder();

let folder: string;
let plugin: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wissel-plugin-files-'));
  plugin = join(folder, 'plugin');

  await mkdir(join(folder, 'outside', 'folder'), { recursive: true });
  await mkdir(join(plugin, 'locales', 'nested'), { recursive: true });
  await mkdir(join(plugin, 'assets'));
  await writeFile(join(folder, 'outside', 'secret.txt'), 'secret');
  await writeFile(join(folder, 'outside', 'folder', 'secret.txt'), 'secret');
  await writeFile(join(plugin, 'manifest.json'), '{}');
  await writeFile(join(plugin, 'locales', 'en.json'), '{"name":"Archive"}');
  await writeFile(join(plugin, 'locales', 'de.json'), '{"name":"Archiv"}');
  await writeFile(join(plugin, 'assets', 'icon.png'), 'icon');
  await symlink('../outside/secret.txt', join(plugin, 'secret.txt'));
  await symlink('../outside/folder', join(plugin, 'linked'));
  await symlink('assets/icon.png', join(plugin, 'icon.png'));
  await symlink('missing.txt', join(plugin, 'dangling.txt'));
  await symlink('plugin', join(folder, 'plugin-link'));
});

afterAll(() => rm(folder, { recursive: true, force: true }));

/** The text of the file at `path` in `files`, or what `read` answered if there is none. */
async function textAt(files: PluginFiles, path: string) {
  const read = await files.read(path);

  return read.ok ? new TextDecoder().decode(read.bytes) : read;
}

describe('folderFiles', () => {
  it('reads a file at the root of the folder and in a folder inside it', async () => {
    const files = folderFiles(plugin);

    expect(await textAt(files, 'manifest.json')).toBe('{}');
    expect(await textAt(files, 'locales/en.json')).toBe('{"name":"Archive"}');
  });

  it('reads a file through a symbolic link that stays inside the folder', async () => {
    expect(await textAt(folderFiles(plugin), 'icon.png')).toBe('icon');
  });

  it('reads the files of a folder reached through a symbolic link', async () => {
    expect(await textAt(folderFiles(join(folder, 'plugin-link')), 'assets/icon.png')).toBe('icon');
  });

  it.each(['secret.txt', 'linked/secret.txt'])(
    'refuses %j, which a symbolic link leads outside the folder',
    async (path) => {
      expect(await folderFiles(plugin).read(path)).toEqual({ ok: false, problem: OUTSIDE });
    }
  );

  it.each(['missing.txt', 'missing/en.json', 'manifest.json/en.json', 'dangling.txt'])(
    'finds nothing at %j',
    async (path) => {
      expect(await folderFiles(plugin).read(path)).toEqual({ ok: false, problem: NOTHING_THERE });
    }
  );

  it.each(['Manifest.json', 'Locales/en.json'])(
    'refuses %j, which differs in case from the name on the disk',
    async (path) => {
      expect(await folderFiles(plugin).read(path)).toEqual({ ok: false, problem: CASE_DIFFERS });
    }
  );

  it('refuses a path that is not a safe relative path', async () => {
    expect(await folderFiles(plugin).read('../outside/secret.txt')).toEqual({
      ok: false,
      problem: 'A segment of the path starts with a dot',
    });
  });

  it('refuses to read a folder', async () => {
    expect(await folderFiles(plugin).read('locales')).toEqual({
      ok: false,
      problem: 'There is a folder at this path, not a file',
    });
  });

  it('lists the files directly in a folder, its folders left out', async () => {
    const listed = await folderFiles(plugin).list('locales');

    expect(listed.ok && [...listed.names].sort()).toEqual(['de.json', 'en.json']);
  });

  it.each([
    ['missing', NOTHING_THERE],
    ['manifest.json', 'There is a file at this path, not a folder'],
    ['linked', OUTSIDE],
  ])('lists nothing at %j', async (path, problem) => {
    expect(await folderFiles(plugin).list(path)).toEqual({ ok: false, problem });
  });
});

describe('archiveFiles', () => {
  const files = archiveFiles(
    new Map([
      ['manifest.json', encoder.encode('{}')],
      ['locales/en.json', encoder.encode('{"name":"Archive"}')],
      ['locales/nested/en.json', encoder.encode('{}')],
    ])
  );

  it('reads a file by its path', async () => {
    expect(await textAt(files, 'locales/en.json')).toBe('{"name":"Archive"}');
  });

  it('finds nothing at a path it has no file at, telling when only the case differs', async () => {
    expect(await files.read('missing.txt')).toEqual({ ok: false, problem: NOTHING_THERE });
    expect(await files.read('Manifest.json')).toEqual({ ok: false, problem: CASE_DIFFERS });
  });

  it('lists the files directly in a folder, its folders left out', async () => {
    expect(await files.list('locales')).toEqual({ ok: true, names: ['en.json'] });
  });

  it('lists nothing for a folder it has no files in', async () => {
    expect(await files.list('assets')).toEqual({ ok: false, problem: NOTHING_THERE });
  });
});
