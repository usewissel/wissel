import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open as openFile, rename, rm, writeFile } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';

/** The folder of the root that holds the files not saved yet, hidden by its dot, which no plugin's id starts with. */
const PARTIAL_FOLDER = '.partial';

/** The most bytes a name in a folder holds. */
const MAX_NAME_BYTES = 255;

const encoder = new TextEncoder();

/** A file a download writes, kept in the partial folder until it is saved or discarded. */
export interface PartialFile {
  /** Writes `bytes` at the end of the file. */
  append(bytes: Uint8Array): Promise<void>;
  /** Cuts the file to its first `length` bytes, where what is written next goes. */
  truncate(length: number): Promise<void>;
  /** Closes the file, which stays where it is. */
  close(): Promise<void>;
}

/** The folders the host saves what plugins download and write in: one for each plugin, inside the root. */
export interface DownloadFolders {
  /** The download folder of the plugin `plugin`. */
  folderOf(plugin: string): string;
  /**
   * Deletes the partial folder, with whatever an earlier run of the app left in it. It does so once in a run: the
   * first file made in the partial folder waits for it, and calls after it has succeeded change nothing.
   */
  clear(): Promise<void>;
  /** Makes the partial file of the download item `id`, marked as a file from the internet before a byte is in it. */
  open(id: number): Promise<PartialFile>;
  /**
   * Makes the partial folder of the download item `id`, in place of its partial file, for an item whose streams are
   * downloaded each to a file of their own and put together, and resolves with its path.
   */
  openFolder(id: number): Promise<string>;
  /** Makes the file `file` in a partial folder, for a stream. It is not marked: it never leaves the partial folder. */
  create(file: string): Promise<PartialFile>;
  /**
   * Saves the partial file of the item `id`, closed, at `path` in `folder`, the download folder of its plugin, or, if
   * that name is taken, at a free one beside it, `name (2).ext` and on, as the file system tells: a name is taken by
   * whatever it holds, a file or a folder, in another case or another Unicode normalization included where the file
   * system ignores those. The folders on the way are made as needed. Resolves with the path the file was saved at,
   * relative to `folder`.
   */
  save(id: number, folder: string, path: string): Promise<string>;
  /**
   * Saves `file`, closed, the result put together in the partial folder of the item `id`, marked as a file from the
   * internet first, as `save` saves a partial file, and deletes the partial folder.
   */
  saveResult(id: number, file: string, folder: string, path: string): Promise<string>;
  /** Deletes the partial file or folder of the item `id`, its files closed, if it is still there. */
  discard(id: number): Promise<void>;
  /**
   * Writes `bytes`, the image of a cover, into a file of its own in the partial folder, named with `extension`, and
   * resolves with its path. It is not marked: it never leaves the partial folder.
   */
  keepCover(bytes: Uint8Array, extension: '.jpg' | '.png'): Promise<string>;
  /** Deletes the file of a cover `keepCover` wrote, if it is still there. */
  discardCover(file: string): Promise<void>;
  /**
   * Writes `content` as a text file at `path` in the download folder of the plugin `plugin`, marked as a file from the
   * internet, in place of whatever file is there, in one step: the file is never seen half written. The folders on the
   * way are made as needed. Once `signal` is aborted, the file is not put in place.
   */
  write(plugin: string, path: string, content: string, signal: AbortSignal): Promise<void>;
}

export interface DownloadFoldersOptions {
  /** The root folder, which holds the download folder of every plugin. */
  root: string;
  /** Marks `file` as a file from the internet. */
  mark(file: string): Promise<void>;
}

/**
 * Keeps the plugins' download folders in `root`, each named by its plugin's id, and a partial folder beside them that
 * holds what is being downloaded or written until it is put in its place, so that a download that does not finish
 * leaves nothing in a plugin's folder. A path is relative to a plugin's folder and has passed the contract's rules;
 * every folder on its way, the plugin's folder included, must be a folder and not a link, so that nothing is written
 * outside the plugin's folder. The first access to the root in a run, which may wait for the user to let the app in,
 * as macOS asks for the Downloads folder, is one for all callers: the others wait for it, and once it fails, the next
 * call tries again.
 */
export function createDownloadFolders({ root, mark }: DownloadFoldersOptions): DownloadFolders {
  const partials = join(root, PARTIAL_FOLDER);
  let clearing: Promise<void> | undefined;
  let reached: Promise<void> | undefined;

  function clear(): Promise<void> {
    clearing ??= rm(partials, { recursive: true, force: true }).catch((error: unknown) => {
      clearing = undefined;
      throw error;
    });

    return clearing;
  }

  /** The first access to the root in this run: the partial folder cleared, then made. */
  function reach(): Promise<void> {
    reached ??= (async () => {
      await clear();
      await mkdir(partials, { recursive: true });
    })().catch((error: unknown) => {
      reached = undefined;
      throw error;
    });

    return reached;
  }

  /** Makes the partial folder, once the first access to the root has succeeded, if it is not there any more. */
  async function makePartials(): Promise<void> {
    await reach();
    await mkdir(partials, { recursive: true });
  }

  function partialOf(id: number): string {
    return join(partials, String(id));
  }

  /**
   * Puts `file`, closed, of the item `id` at `path` in `folder`, or at a free name beside it, as `save` tells, then
   * deletes the partial file or folder of the item, and resolves with the path the file was saved at.
   */
  async function place(file: string, id: number, folder: string, path: string): Promise<string> {
    const { folders, name } = split(path);
    const into = await makeFolders(folder, folders, path);

    for (let number = 1; ; number++) {
      const saved = number === 1 ? name : numbered(name, number);

      try {
        await link(file, join(into, saved));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          continue;
        }

        throw error;
      }

      await rm(partialOf(id), { recursive: true, force: true });

      return [...folders, saved].join('/');
    }
  }

  return {
    folderOf: (plugin) => join(root, plugin),
    clear,
    async open(id) {
      await makePartials();

      const file = partialOf(id);
      const handle = await openFile(file, 'ax');

      try {
        await mark(file);
      } catch (error) {
        await handle.close();
        await rm(file, { force: true });
        throw error;
      }

      return partialFile(handle);
    },
    async openFolder(id) {
      await makePartials();

      const folder = partialOf(id);

      await mkdir(folder);

      return folder;
    },
    create: async (file) => partialFile(await openFile(file, 'ax')),
    save: (id, folder, path) => place(partialOf(id), id, folder, path),
    async saveResult(id, file, folder, path) {
      await mark(file);

      return place(file, id, folder, path);
    },
    discard: (id) => rm(partialOf(id), { recursive: true, force: true }),
    async keepCover(bytes, extension) {
      await makePartials();

      const file = join(partials, `cover-${randomUUID()}${extension}`);

      await writeFile(file, bytes, { flag: 'wx' });

      return file;
    },
    discardCover: (file) => rm(file, { force: true }),
    async write(plugin, path, content, signal) {
      await makePartials();

      const { folders, name } = split(path);
      const into = await makeFolders(join(root, plugin), folders, path);
      const temporary = join(partials, `write-${randomUUID()}`);

      try {
        await writeFile(temporary, content, { flag: 'wx' });
        await mark(temporary);
        signal.throwIfAborted();
        await rename(temporary, join(into, name));
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
  };
}

/** A partial file written through `handle`, opened to append, so that what is written after a cut goes at its end. */
function partialFile(handle: FileHandle): PartialFile {
  return {
    append: (bytes) => handle.appendFile(bytes),
    truncate: (length) => handle.truncate(length),
    close: () => handle.close(),
  };
}

/** The folders of `path`, a relative path of segments joined by `/`, and the name at its end. */
function split(path: string): { folders: string[]; name: string } {
  const slash = path.lastIndexOf('/');

  return { folders: slash === -1 ? [] : path.slice(0, slash).split('/'), name: path.slice(slash + 1) };
}

/**
 * Makes `folder`, a plugin's download folder, and the folders `folders` inside it, one in the other, where they are
 * not there yet, and resolves with the last. Each must turn out a folder and not a link, or it stops, naming the
 * place on `path` where it stopped, before it makes anything past it.
 */
async function makeFolders(folder: string, folders: readonly string[], path: string): Promise<string> {
  await mkdir(folder, { recursive: true });

  if (!(await lstat(folder)).isDirectory()) {
    throw new Error(`The download folder ${folder} is not a folder`);
  }

  let current = folder;

  for (const [index, segment] of folders.entries()) {
    current = join(current, segment);

    try {
      await mkdir(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
    }

    if (!(await lstat(current)).isDirectory()) {
      throw new Error(`The path ${path} leads through ${folders.slice(0, index + 1).join('/')}, which is not a folder`);
    }
  }

  return current;
}

/**
 * `name` with ` (number)` before its extension, the part from its last dot, its stem shortened to keep the name within
 * 255 bytes; past the end of the whole name, shortened, where the extension leaves no room for the stem.
 */
function numbered(name: string, number: number): string {
  const suffix = ` (${number})`;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  const shortened = truncate(stem, MAX_NAME_BYTES - byteLength(suffix) - byteLength(extension));

  if (shortened !== '') {
    return shortened + suffix + extension;
  }

  return truncate(name, MAX_NAME_BYTES - byteLength(suffix)) + suffix;
}

/** The longest start of `text`, whole characters, that holds at most `maxBytes` bytes in UTF-8. */
function truncate(text: string, maxBytes: number): string {
  let bytes = 0;
  let end = 0;

  for (const character of text) {
    bytes += byteLength(character);

    if (bytes > maxBytes) {
      break;
    }

    end += character.length;
  }

  return text.slice(0, end);
}

function byteLength(text: string): number {
  return encoder.encode(text).length;
}
