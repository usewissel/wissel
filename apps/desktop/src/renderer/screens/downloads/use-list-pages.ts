import { useEffect, useRef, useState } from 'react';

import { failureMessage } from '../../ipc/client';

import { pagesOfRows, pagesToAsk, rowsOf, withPage } from './list-pages';
import type { HeldPage } from './list-pages';

/** The rows of a list the main process gives a page at a time, as the interface shows them. */
export interface ListRows<Item> {
  /** The rows asked for, `undefined` where their page has not come yet. */
  rows: (Item | undefined)[];
  /** Why the last asking failed, if it did. */
  error: string | null;
}

/**
 * The rows from `start` up to `end`, not included, of a list whose pages `ask` gives, asked for again whenever the
 * list's `changes` grows: only the pages that hold those rows, each once for a change of the list. The rows of a page
 * stay as they were until the answer of a new asking comes; an answer that a later one has overtaken is dropped. `ask`
 * is to stay the same function from one render to the next.
 */
export function useListPages<Item extends { id: number }>(
  ask: (page: number) => Promise<readonly Item[]>,
  changes: number,
  start: number,
  end: number
): ListRows<Item> {
  const [held, setHeld] = useState<ReadonlyMap<number, HeldPage<Item>>>(() => new Map());
  const [error, setError] = useState<string | null>(null);
  const askedRef = useRef(new Map<number, number>());

  useEffect(() => {
    for (const page of pagesToAsk(pagesOfRows(start, end), askedRef.current, changes)) {
      askedRef.current.set(page, changes);
      ask(page).then(
        (items) => {
          setHeld((current) => withPage(current, page, { changes, items }));
          setError(null);
        },
        (cause: unknown) => {
          if (askedRef.current.get(page) === changes) {
            askedRef.current.delete(page);
          }

          setError(failureMessage(cause));
        }
      );
    }
  }, [ask, changes, start, end]);

  return { rows: rowsOf(held, start, end), error };
}
