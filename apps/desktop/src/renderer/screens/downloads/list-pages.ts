import { DOWNLOADS_PAGE } from '../../../shared/ipc/downloads';

/** A page of a list as the interface holds it: its items, as the list was at its `changes`-th change. */
export interface HeldPage<Item> {
  changes: number;
  items: readonly Item[];
}

/** The numbers of the pages that hold the rows from `start` up to `end`, not included, `size` rows to a page. */
export function pagesOfRows(start: number, end: number, size = DOWNLOADS_PAGE): number[] {
  if (end <= start) {
    return [];
  }

  const first = Math.floor(start / size);
  const last = Math.floor((end - 1) / size);

  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

/**
 * Those of `pages` to ask for at the list's `changes`-th change: the pages not asked for at it yet, `asked` keeping the
 * change each page was last asked for at.
 */
export function pagesToAsk(pages: readonly number[], asked: ReadonlyMap<number, number>, changes: number): number[] {
  return pages.filter((page) => (asked.get(page) ?? -1) < changes);
}

/**
 * `held` with `answer`, the items of the page `page`, in place of what it holds of the page, unless that is from as
 * late a change of the list or later: an answer that a later one has overtaken is dropped.
 */
export function withPage<Item>(
  held: ReadonlyMap<number, HeldPage<Item>>,
  page: number,
  answer: HeldPage<Item>
): ReadonlyMap<number, HeldPage<Item>> {
  if ((held.get(page)?.changes ?? -1) >= answer.changes) {
    return held;
  }

  return new Map(held).set(page, answer);
}

/**
 * The rows from `start` up to `end`, not included, of the pages `held`, `size` rows to a page: `undefined` where a page
 * is not held yet, and where an item is among the rows before it already, as it may be while pages of different
 * changes of the list are held.
 */
export function rowsOf<Item extends { id: number }>(
  held: ReadonlyMap<number, HeldPage<Item>>,
  start: number,
  end: number,
  size = DOWNLOADS_PAGE
): (Item | undefined)[] {
  const seen = new Set<number>();

  return Array.from({ length: Math.max(0, end - start) }, (_, offset) => {
    const row = start + offset;
    const item = held.get(Math.floor(row / size))?.items[row % size];

    if (item === undefined || seen.has(item.id)) {
      return undefined;
    }

    seen.add(item.id);

    return item;
  });
}
