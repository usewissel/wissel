import { useEffect, useState } from 'react';

import { client, failureMessage } from '../../ipc/client';
import { useHostStore } from '../../state/store';

/** The main process's answer about a link: the ids of the plugins that fit it, in order, or why it gave none. */
export type PluginMatches = { kind: 'plugins'; ids: string[] } | { kind: 'failed'; message: string };

/**
 * Asks the main process which installed plugins fit `url`, and asks again whenever the installed plugins change.
 * Gives `null` while there is no link, and otherwise the last answer that came, so that the plugins shown stay until
 * the answer about a new link comes; an answer about a link or plugins already replaced is dropped.
 */
export function usePluginMatches(url: string | null): PluginMatches | null {
  const plugins = useHostStore((state) => state.plugins);
  const [matches, setMatches] = useState<PluginMatches | null>(null);

  useEffect(() => {
    if (url === null) {
      return;
    }

    let current = true;

    client.invoke('links:match', { url }).then(
      ({ plugins: ids }) => {
        if (current) {
          setMatches({ kind: 'plugins', ids });
        }
      },
      (error: unknown) => {
        if (current) {
          setMatches({ kind: 'failed', message: failureMessage(error) });
        }
      }
    );

    return () => {
      current = false;
    };
  }, [url, plugins]);

  return url === null ? null : matches;
}
