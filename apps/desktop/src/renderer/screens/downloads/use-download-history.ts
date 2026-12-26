import { useEffect, useState } from 'react';

import { client, failureMessage } from '../../ipc/client';
import { useHostStore } from '../../state/store';

import { historyPages } from './history-pages';
import type { HistoryPages } from './history-pages';

/** The history of downloads as the downloads screen shows it. */
export interface DownloadHistory extends HistoryPages {
  /** Whether the first answer has not come yet. */
  loading: boolean;
  /** Why the last asking failed, if it did. */
  error: string | null;
  /** Shows one page more. */
  showMore: () => void;
}

/**
 * The first pages of the history of downloads, one at first and one more at each `showMore`, asked again whenever the
 * history changes. The items shown stay until the answer of a new asking comes; an answer that a later asking has
 * overtaken is dropped.
 */
export function useDownloadHistory(): DownloadHistory {
  const changes = useHostStore((state) => state.history);
  const [pages, setPages] = useState(1);
  const [shown, setShown] = useState<HistoryPages | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;

    historyPages((before) => client.invoke('downloads:history', { before }), pages).then(
      (loaded) => {
        if (current) {
          setShown(loaded);
          setError(null);
        }
      },
      (cause: unknown) => {
        if (current) {
          setError(failureMessage(cause));
        }
      }
    );

    return () => {
      current = false;
    };
  }, [changes, pages]);

  return {
    items: shown?.items ?? [],
    more: shown?.more ?? false,
    loading: shown === null,
    error,
    showMore: () => setPages((count) => count + 1),
  };
}
