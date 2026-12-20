import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { relativePathProblem } from '@wissel/sdk/schemas';

/** A file of a plugin: its bytes, or why the plugin has none at the path asked for. */
export type FileRead = { ok: true; bytes: Uint8Array } | { ok: false; problem: string };

/** The names of the files directly in a folder of a plugin, or why the plugin has no folder at the path asked for. */
export type FolderList = { ok: true; names: string[] } | { ok: false; problem: string };

/** What a path inside a folder leads to: its real path, or why it leads nowhere the host reads. */
export type Resolution = { ok: true; path: string } | { ok: false; problem: string };

/** The files of a plugin, by their paths inside it: relative paths with `/` between segments. */
export interface PluginFiles {
  read(path: string): Promise<FileRead>;
  /**
   * Lists the files directly in the folder at `path`, leaving out its folders and the files whose names start with a
   * dot, such as the `.DS_Store` that Finder leaves, which no path of a plugin can name.
   */
  list(path: string): Promise<FolderList>;
}

const NOTHING_THERE = 'There is nothing at this path';
const CASE_DIFFERS = 'A name on this path differs only in case from the name the plugin has';
const OUTSIDE = "The path leads outside the plugin's folder";

/** The files of a plugin unpacked from its archive into memory, `files` by their paths. */
export function archiveFiles(files: ReadonlyMap<string, Uint8Array>): PluginFiles {
  return {
    read: (path) => Promise.resolve(readFromArchive(files, path)),
    list: (path) => Promise.resolve(listInArchive(files, path)),
  };
}

function readFromArchive(files: ReadonlyMap<string, Uint8Array>, path: string): FileRead {
  const bytes = files.get(path);

  if (bytes) {
    return { ok: true, bytes };
  }

  const lower = path.toLowerCase();

  return {
    ok: false,
    problem: [...files.keys()].some((file) => file.toLowerCase() === lower) ? CASE_DIFFERS : NOTHING_THERE,
  };
}

function listInArchive(files: ReadonlyMap<string, Uint8Array>, path: string): FolderList {
  const prefix = `${path}/`;
  const inside = [...files.keys()].filter((file) => file.startsWith(prefix));

  if (inside.length === 0) {
    return { ok: false, problem: NOTHING_THERE };
  }

  const names = inside.map((file) => file.slice(prefix.length)).filter((name) => !name.includes('/'));

  return { ok: true, names };
}

/** The files of a plugin in the folder `root`, each read through `resolveInside`. */
export function folderFiles(root: string): PluginFiles {
  return {
    async read(path) {
      const resolution = await resolveInside(root, path);

      if (!resolution.ok) {
        return resolution;
      }

      if (!(await stat(resolution.path)).isFile()) {
        return { ok: false, problem: 'There is a folder at this path, not a file' };
      }

      return { ok: true, bytes: await readFile(resolution.path) };
    },
    async list(path) {
      const resolution = await resolveInside(root, path);

      if (!resolution.ok) {
        return resolution;
      }

      if (!(await stat(resolution.path)).isDirectory()) {
        return { ok: false, problem: 'There is a file at this path, not a folder' };
      }

      const entries = await readdir(resolution.path, { withFileTypes: true });

      const names = entries
        .filter((entry) => !entry.isDirectory() && !entry.name.startsWith('.'))
        .map((entry) => entry.name);

      return { ok: true, names };
    },
  };
}

/**
 * Resolves `path`, a path inside the folder `root`, to the real path of what it names. A path is refused when it is
 * not a safe relative path, when a name on it differs in case from the name on the disk, and when its real path, with
 * symbolic links resolved, lies outside the real path of `root`.
 */
export async function resolveInside(root: string, path: string): Promise<Resolution> {
  const pathProblem = relativePathProblem(path);

  if (pathProblem) {
    return { ok: false, problem: pathProblem };
  }

  let current = root;

  for (const segment of path.split('/')) {
    const names = await namesIn(current);

    if (!names?.includes(segment)) {
      const lower = segment.toLowerCase();

      return { ok: false, problem: names?.some((name) => name.toLowerCase() === lower) ? CASE_DIFFERS : NOTHING_THERE };
    }

    current = join(current, segment);
  }

  const real = await realpathOf(current);
  const realRoot = await realpath(root);

  if (real === undefined) {
    return { ok: false, problem: NOTHING_THERE };
  }

  return real.startsWith(realRoot + sep) ? { ok: true, path: real } : { ok: false, problem: OUTSIDE };
}

/** The names in the folder `folder`, or `undefined` if there is no folder there. */
async function namesIn(folder: string): Promise<string[] | undefined> {
  try {
    return await readdir(folder);
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }

    throw error;
  }
}

/** The real path of `path`, or `undefined` if it leads nowhere, as a symbolic link to nothing does. */
async function realpathOf(path: string): Promise<string | undefined> {
  try {
    return await realpath(path);
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }

    throw error;
  }
}

function isMissing(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException;

  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP';
}
