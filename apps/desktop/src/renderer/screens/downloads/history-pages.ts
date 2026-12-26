import type { CallResult } from '../../../shared/ipc/contract';
import type { HistoryCursor, HistoryItem } from '../../../shared/ipc/downloads';

/** The items of the first pages of the history, the last to end first, and whether a page follows them. */
export interface HistoryPages {
  items: HistoryItem[];
  more: boolean;
}

/** Asks the main process for the page of the history after `before`, or its first page. */
type AskPage = (before: HistoryCursor | null) => Promise<CallResult<'downloads:history'>>;

/** The first `pages` pages of the history, asked one after another with `ask`, fewer if the history ends sooner. */
export async function historyPages(ask: AskPage, pages: number): Promise<HistoryPages> {
  const items: HistoryItem[] = [];
  let before: HistoryCursor | null = null;

  for (let page = 0; page < pages; page++) {
    const { items: pageItems, next }: CallResult<'downloads:history'> = await ask(before);

    items.push(...pageItems);

    if (next === null) {
      return { items, more: false };
    }

    before = next;
  }

  return { items, more: true };
}
