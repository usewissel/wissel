import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { PluginRecord } from './registry';

const STAGING = '.staging';

/**
 * Writes `files`, the files of the plugin `id` by their paths, as a new copy of the plugin in `folder`, the folder of
 * plugins in the host's data. The files are written into a folder of their own in `.staging` first and then moved
 * into the plugin's folder with one `rename`, so a copy is either there whole or not at all. Resolves with the copy's
 * name.
 */
export async function writeCopy(folder: string, id: string, files: ReadonlyMap<string, Uint8Array>): Promise<string> {
  const name = randomUUID();
  const staging = join(folder, STAGING, name);

  try {
    await mkdir(staging, { recursive: true });

    for (const [path, bytes] of files) {
      const file = join(staging, ...path.split('/'));

      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, bytes);
    }

    await mkdir(join(folder, id), { recursive: true });
    await rename(staging, join(folder, id, name));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }

  return name;
}

/** The folder of the copy `name` of the plugin `id` in `folder`. */
export function copyFolder(folder: string, id: string, name: string): string {
  return join(folder, id, name);
}

/** Deletes the copies of the plugin `id` in `folder` but `keep`, or the plugin's folder whole when there is no `keep`. */
export async function removeCopies(folder: string, id: string, keep?: string): Promise<void> {
  if (keep === undefined) {
    await rm(join(folder, id), { recursive: true, force: true });
    return;
  }

  const names = await readdir(join(folder, id));

  await Promise.all(
    names.filter((name) => name !== keep).map((name) => rm(join(folder, id, name), { recursive: true, force: true }))
  );
}

/**
 * Deletes from `folder` everything that `records` do not name: the staging folder, the folder of every plugin not
 * installed from an archive, and every copy of an installed one but the copy its record names.
 */
export async function cleanUpCopies(folder: string, records: readonly PluginRecord[]): Promise<void> {
  const copies = new Map(
    records.filter((record) => record.source === 'archive').map((record) => [record.id, record.path])
  );
  const names = await namesIn(folder);

  await Promise.all(
    names.map((name) => {
      const copy = copies.get(name);

      return copy === undefined
        ? rm(join(folder, name), { recursive: true, force: true })
        : removeCopies(folder, name, copy);
    })
  );
}

/** The names in `folder`, none if there is no such folder yet. */
async function namesIn(folder: string): Promise<string[]> {
  try {
    return await readdir(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }

    throw error;
  }
}
