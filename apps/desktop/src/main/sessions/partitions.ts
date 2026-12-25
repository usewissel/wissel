import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const PREFIX = 'plugin.';

/**
 * The partition of the plugin `id`'s session. It is kept on the disk, so that the session's cookies outlive the app's
 * runs, in the folder `plugin.<id>` of the app's partitions: the characters of an id are kept as they are there.
 */
export function pluginPartition(id: string): string {
  return `persist:${PREFIX}${id}`;
}

/**
 * Deletes, from `folder`, the app's folder of partitions, the folders of the sessions of plugins not among
 * `installed`: a session cannot be let go of while the app runs, nor its folder deleted, so removing a plugin clears its
 * session and leaves the folder to this. Run before any plugin's session is loaded. A folder that does not exist yet
 * holds nothing to delete.
 */
export async function removeSessionsLeft(folder: string, installed: ReadonlySet<string>): Promise<void> {
  const names = await namesIn(folder);

  await Promise.all(
    names
      .filter((name) => name.startsWith(PREFIX) && !installed.has(name.slice(PREFIX.length)))
      .map((name) => rm(join(folder, name), { recursive: true, force: true }))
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
