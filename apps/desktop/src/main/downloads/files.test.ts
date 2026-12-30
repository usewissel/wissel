import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createDownloadFolders } from './files';
import type { DownloadFolders } from './files';

const PLUGIN = 'example.archive';

const encoder = new TextEncoder();

/** Whether the file system of the temporary folder takes two names that differ only in case for one. */
const ignoresCase = await (async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wissel-case-'));

  try {
    await writeFile(join(folder, 'Name'), '');

    return await stat(join(folder, 'name')).then(
      () => true,
      () => false
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
})();

let base: string;
let root: string;
let marked: { file: string; size: number }[];
let mark: (file: string) => Promise<void>;
let folders: DownloadFolders;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'wissel-downloads-'));
  root = join(base, 'Wissel');
  marked = [];
  mark = async (file) => {
    marked.push({ file, size: (await stat(file)).size });
  };
  folders = createDownloadFolders({ root, mark: (file) => mark(file) });
});

afterEach(() => rm(base, { recursive: true, force: true }));

/** The path of `path` in the download folder of the plugin. */
function inPlugin(...path: string[]): string {
  return join(root, PLUGIN, ...path);
}

/** Downloads `content` as the item `id`, without saving it. */
async function downloaded(id: number, content = `item ${id}`): Promise<void> {
  const partial = await folders.open(id);

  await partial.append(encoder.encode(content));
  await partial.close();
}

/** Downloads `content` as the item `id` and saves it at `path` in the plugin's folder. */
async function download(id: number, path: string, content?: string): Promise<string> {
  await downloaded(id, content);

  return folders.save(id, folders.folderOf(PLUGIN), path);
}

async function namesIn(folder: string): Promise<string[]> {
  return (await readdir(folder)).sort();
}

describe('createDownloadFolders', () => {
  it('keeps the download folder of each plugin in the root, named by its id', () => {
    expect(folders.folderOf(PLUGIN)).toBe(join(root, PLUGIN));
  });

  describe('downloads', () => {
    it('makes the partial file in the hidden partial folder, marked before a byte is in it', async () => {
      const partial = await folders.open(1);

      expect(marked).toEqual([{ file: join(root, '.partial', '1'), size: 0 }]);

      await partial.append(encoder.encode('film'));
      await partial.close();

      expect(await readFile(join(root, '.partial', '1'), 'utf8')).toBe('film');
      await expect(stat(inPlugin())).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('saves a download at its path, making the folders on the way only then, and leaves no partial file', async () => {
      await expect(download(1, 'Films/2024/A film.mp4', 'film')).resolves.toBe('Films/2024/A film.mp4');

      expect(await readFile(inPlugin('Films', '2024', 'A film.mp4'), 'utf8')).toBe('film');
      expect(await namesIn(join(root, '.partial'))).toEqual([]);
    });

    it('saves at a free name beside a name that is taken, by a file or a folder, and leaves what takes it be', async () => {
      await mkdir(inPlugin('film (2).mp4'), { recursive: true });
      await writeFile(inPlugin('film.mp4'), 'the first');

      await expect(download(1, 'film.mp4', 'the third')).resolves.toBe('film (3).mp4');

      expect(await readFile(inPlugin('film.mp4'), 'utf8')).toBe('the first');
      expect(await readFile(inPlugin('film (3).mp4'), 'utf8')).toBe('the third');
    });

    it('gives the name to the download of a path that finishes first', async () => {
      await downloaded(1, 'queued first');
      await downloaded(2, 'finished first');

      await expect(folders.save(2, folders.folderOf(PLUGIN), 'a.mp4')).resolves.toBe('a.mp4');
      await expect(folders.save(1, folders.folderOf(PLUGIN), 'a.mp4')).resolves.toBe('a (2).mp4');
      expect(await readFile(inPlugin('a.mp4'), 'utf8')).toBe('finished first');
    });

    it.each([
      ['README', 'README (2)'],
      ['archive.tar.gz', 'archive.tar (2).gz'],
      ['Albums/A.B/cover', 'Albums/A.B/cover (2)'],
    ])('numbers %j as %j', async (path, free) => {
      await download(1, path);

      await expect(download(2, path)).resolves.toBe(free);
    });

    it('shortens the stem of a long name to keep the name within 255 bytes', async () => {
      const name = `${'я'.repeat(125)}.mp4`;

      await download(1, name);

      await expect(download(2, name)).resolves.toBe(`${'я'.repeat(123)} (2).mp4`);
    });

    it('numbers a name whose extension leaves no room for its stem at its very end', async () => {
      const name = `a.${'x'.repeat(253)}`;

      await download(1, name);

      await expect(download(2, name)).resolves.toBe(`a.${'x'.repeat(249)} (2)`);
    });

    it.runIf(ignoresCase)('takes a name that differs only in case for one taken', async () => {
      await download(1, 'films/film.mp4');

      await expect(download(2, 'Films/Film.mp4')).resolves.toBe('Films/Film (2).mp4');
      expect(await namesIn(inPlugin())).toEqual(['films']);
    });

    it('refuses a path that leads through a link, and makes nothing past it', async () => {
      await mkdir(join(base, 'outside'));
      await mkdir(inPlugin(), { recursive: true });
      await symlink(join(base, 'outside'), inPlugin('linked'));
      await downloaded(1);

      await expect(folders.save(1, folders.folderOf(PLUGIN), 'linked/new/film.mp4')).rejects.toThrow(
        'The path linked/new/film.mp4 leads through linked, which is not a folder'
      );
      expect(await namesIn(join(base, 'outside'))).toEqual([]);
    });

    it('refuses a path that leads through a file', async () => {
      await mkdir(inPlugin(), { recursive: true });
      await writeFile(inPlugin('Films'), 'a file');
      await downloaded(1);

      await expect(folders.save(1, folders.folderOf(PLUGIN), 'Films/film.mp4')).rejects.toThrow(
        'The path Films/film.mp4 leads through Films, which is not a folder'
      );
    });

    it('refuses a download folder that is a link', async () => {
      await mkdir(join(base, 'outside'));
      await mkdir(root, { recursive: true });
      await symlink(join(base, 'outside'), inPlugin());
      await downloaded(1);

      await expect(folders.save(1, folders.folderOf(PLUGIN), 'film.mp4')).rejects.toThrow(
        `The download folder ${inPlugin()} is not a folder`
      );
      expect(await namesIn(join(base, 'outside'))).toEqual([]);
    });

    it('discards a partial file, and lets one already gone be', async () => {
      await downloaded(1);

      await folders.discard(1);
      await folders.discard(1);

      expect(await namesIn(join(root, '.partial'))).toEqual([]);
    });

    it('leaves no partial file when it cannot be marked', async () => {
      mark = () => Promise.reject(new Error('xattr failed'));

      await expect(folders.open(1)).rejects.toThrow('xattr failed');
      expect(await namesIn(join(root, '.partial'))).toEqual([]);
    });
  });

  describe('downloads put together', () => {
    /** Makes the partial folder of the item `id`, with a file of `content` for each of its streams. */
    async function downloadedStreams(id: number, ...contents: string[]): Promise<string> {
      const folder = await folders.openFolder(id);

      for (const [index, content] of contents.entries()) {
        const partial = await folders.create(join(folder, String(index)));

        await partial.append(encoder.encode(content));
        await partial.close();
      }

      return folder;
    }

    it('makes the partial folder of an item, with a file for each stream, none of them marked', async () => {
      const folder = await downloadedStreams(1, 'video', 'audio');

      expect(folder).toBe(join(root, '.partial', '1'));
      expect(await namesIn(folder)).toEqual(['0', '1']);
      expect(await readFile(join(folder, '1'), 'utf8')).toBe('audio');
      expect(marked).toEqual([]);
    });

    it('saves the result, marked first, at a free name, and deletes the partial folder', async () => {
      const folder = await downloadedStreams(1, 'video', 'audio');

      await writeFile(join(folder, 'result'), 'a film');
      await mkdir(inPlugin(), { recursive: true });
      await writeFile(inPlugin('film.mkv'), 'another film');

      await expect(folders.saveResult(1, join(folder, 'result'), folders.folderOf(PLUGIN), 'film.mkv')).resolves.toBe(
        'film (2).mkv'
      );

      expect(marked).toEqual([{ file: join(folder, 'result'), size: 6 }]);
      expect(await readFile(inPlugin('film (2).mkv'), 'utf8')).toBe('a film');
      expect(await namesIn(join(root, '.partial'))).toEqual([]);
    });

    it('saves no result it cannot mark', async () => {
      const folder = await downloadedStreams(1, 'video');

      await writeFile(join(folder, 'result'), 'a film');
      mark = () => Promise.reject(new Error('xattr failed'));

      await expect(folders.saveResult(1, join(folder, 'result'), folders.folderOf(PLUGIN), 'film.mkv')).rejects.toThrow(
        'xattr failed'
      );
      await expect(stat(inPlugin())).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('discards a partial folder with its files, and lets one already gone be', async () => {
      await downloadedStreams(1, 'video', 'audio');

      await folders.discard(1);
      await folders.discard(1);

      expect(await namesIn(join(root, '.partial'))).toEqual([]);
    });

    it('cuts a stream file, and writes what comes next at its new end', async () => {
      const folder = await folders.openFolder(1);
      const partial = await folders.create(join(folder, '0'));

      await partial.append(encoder.encode('segment one|half of two'));
      await partial.truncate('segment one|'.length);
      await partial.append(encoder.encode('two'));
      await partial.close();

      expect(await readFile(join(folder, '0'), 'utf8')).toBe('segment one|two');
    });

    it('refuses a stream file that is there already', async () => {
      const folder = await downloadedStreams(1, 'video');

      await expect(folders.create(join(folder, '0'))).rejects.toMatchObject({ code: 'EEXIST' });
    });
  });

  describe('covers', () => {
    it('keeps a cover in a file of its own in the partial folder, named with its extension, not marked', async () => {
      const jpeg = await folders.keepCover(encoder.encode('a JPEG'), '.jpg');
      const png = await folders.keepCover(encoder.encode('a PNG'), '.png');

      expect(jpeg).toMatch(new RegExp(`^${join(root, '.partial')}/cover-[0-9a-f-]+\\.jpg$`));
      expect(png).toMatch(/\.png$/);
      expect(await readFile(jpeg, 'utf8')).toBe('a JPEG');
      expect(marked).toEqual([]);
    });

    it('discards the file of a cover, and lets one already gone be', async () => {
      const file = await folders.keepCover(encoder.encode('a JPEG'), '.jpg');

      await folders.discardCover(file);
      await folders.discardCover(file);

      expect(await namesIn(join(root, '.partial'))).toEqual([]);
    });
  });

  describe('the first access to the root', () => {
    it('clears what an earlier run left in the partial folder before the first partial file of this run', async () => {
      await mkdir(join(root, '.partial'), { recursive: true });
      await writeFile(join(root, '.partial', '7'), 'left by a download');
      await writeFile(join(root, '.partial', 'write-left'), 'left by a write');

      const [, partial] = await Promise.all([folders.clear(), folders.open(1)]);

      await partial.close();
      expect(await namesIn(join(root, '.partial'))).toEqual(['1']);
    });

    it('clears once in a run, so a partial file made since stays', async () => {
      const partial = await folders.open(1);

      await partial.close();
      await folders.clear();

      expect(await namesIn(join(root, '.partial'))).toEqual(['1']);
    });

    it('makes nothing when it only clears', async () => {
      await folders.clear();

      await expect(stat(root)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('fails for every call waiting for it, and is tried again by the next call', async () => {
      await writeFile(root, 'a file where the root should be');

      const waiting = await Promise.allSettled([folders.open(1), folders.open(2)]);

      expect(waiting.map(({ status }) => status)).toEqual(['rejected', 'rejected']);

      await rm(root);

      const partial = await folders.open(3);

      await partial.close();
      expect(await namesIn(join(root, '.partial'))).toEqual(['3']);
    });

    it('makes the partial folder again when it was deleted while the app runs', async () => {
      await download(1, 'film.mp4');
      await rm(root, { recursive: true });

      await expect(download(2, 'film.mp4')).resolves.toBe('film.mp4');
    });
  });

  describe('files the plugin writes', () => {
    const signal = new AbortController().signal;

    it('writes a text file at its path, marked, in place of the file there, and leaves nothing behind', async () => {
      await folders.write(PLUGIN, 'Films/film.json', '{"take":1}', signal);
      await folders.write(PLUGIN, 'Films/film.json', '{"take":2}', signal);

      expect(await readFile(inPlugin('Films', 'film.json'), 'utf8')).toBe('{"take":2}');
      expect(marked).toEqual([
        { file: expect.stringMatching(/\/\.partial\/write-[\w-]+$/), size: 10 },
        { file: expect.stringMatching(/\/\.partial\/write-[\w-]+$/), size: 10 },
      ]);
      expect(await namesIn(join(root, '.partial'))).toEqual([]);
    });

    it('refuses a path that leads through a link, and leaves nothing behind', async () => {
      await mkdir(join(base, 'outside'));
      await mkdir(inPlugin(), { recursive: true });
      await symlink(join(base, 'outside'), inPlugin('linked'));

      await expect(folders.write(PLUGIN, 'linked/film.json', '{}', signal)).rejects.toThrow(
        'The path linked/film.json leads through linked, which is not a folder'
      );
      expect(await namesIn(join(base, 'outside'))).toEqual([]);
      expect(await namesIn(join(root, '.partial'))).toEqual([]);
    });

    it('refuses to put a file where a folder is, and leaves nothing behind', async () => {
      await mkdir(inPlugin('film.json'), { recursive: true });

      await expect(folders.write(PLUGIN, 'film.json', '{}', signal)).rejects.toThrow();
      expect(await namesIn(join(root, '.partial'))).toEqual([]);
    });

    it('puts nothing in place once the signal is aborted', async () => {
      const controller = new AbortController();

      controller.abort();

      await expect(folders.write(PLUGIN, 'film.json', '{}', controller.signal)).rejects.toMatchObject({
        name: 'AbortError',
      });
      await expect(stat(inPlugin('film.json'))).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await namesIn(join(root, '.partial'))).toEqual([]);
    });
  });
});
