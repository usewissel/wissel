import type { Plugins } from '../plugins';

import { removeSessionsLeft } from './partitions';

/** The sessions of the installed plugins. */
export interface Sessions<S> {
  /** The session of the plugin `id`, loaded the first time it is asked for, once a clearing of it is over. */
  of(id: string): Promise<S>;
}

export interface SessionsOptions<S> {
  plugins: Pick<Plugins, 'list' | 'onChange'>;
  /** The app's folder of partitions, where the plugins' sessions keep their data. */
  folder: string;
  /** Loads the session of the plugin `id`, and sets it up. */
  load(id: string): Promise<S>;
  /** Closes the connections of the session of the plugin `id`, which was removed, and deletes everything it holds. */
  clear(id: string): Promise<void>;
}

/**
 * Keeps the sessions of the installed plugins, each loaded with `load` the first time it is asked for and kept as long
 * as the app runs, so a plugin removed and installed again finds the session loaded before. Before any is loaded, it
 * deletes from `folder` the sessions of plugins removed in an earlier run; a plugin removed while the app runs has
 * its session cleared with `clear` at once, and its folder is deleted at the next start. A session is given out only
 * once every clearing of it is over.
 */
export async function createSessions<S>({ plugins, folder, load, clear }: SessionsOptions<S>): Promise<Sessions<S>> {
  const sessions = new Map<string, Promise<S>>();
  const clearing = new Map<string, Promise<void>>();
  let installed = idsOf(plugins);

  await removeSessionsLeft(folder, installed);

  plugins.onChange(() => {
    const now = idsOf(plugins);

    for (const id of installed) {
      if (!now.has(id)) {
        clearRemoved(id);
      }
    }

    installed = now;
  });

  /** Clears the session of the plugin `id` once its last clearing is over. */
  function clearRemoved(id: string): void {
    const before = clearing.get(id);
    const cleared = (async () => {
      await before;
      await clear(id);
    })();
    const forget = () => {
      if (clearing.get(id) === cleared) {
        clearing.delete(id);
      }
    };

    clearing.set(id, cleared);
    void cleared.then(forget, forget);
  }

  return {
    async of(id) {
      await clearing.get(id);

      let loaded = sessions.get(id);

      if (!loaded) {
        loaded = load(id);
        sessions.set(id, loaded);
      }

      return loaded;
    },
  };
}

function idsOf(plugins: Pick<Plugins, 'list'>): Set<string> {
  return new Set(plugins.list().map(({ id }) => id));
}
