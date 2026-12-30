import type { ReactNode } from 'react';

import classes from './virtual-list.module.css';

interface VirtualListProps<Item extends { id: number }> {
  /** What the list is called, for those who cannot see it. */
  label: string;
  /** How many rows the list has. */
  count: number;
  /** The height of every row, in pixels. */
  rowHeight: number;
  /** The number of the first row of `rows`, from 0. */
  start: number;
  /** The rows to draw, from `start` on: an item, or `undefined` while it has not come. */
  rows: readonly (Item | undefined)[];
  /** The ref of the element that scrolls the list. */
  scrollerRef: (element: HTMLDivElement | null) => void;
  /** Draws the item of a row. */
  children: (item: Item) => ReactNode;
}

/**
 * A list of `count` rows of one height that draws only `rows`, each at its place, in an element as high as all of them,
 * so that the list scrolls as a whole. A row whose item has not come is drawn empty. Each row tells its place and the
 * size of the list, since most of the list is not drawn.
 */
export function VirtualList<Item extends { id: number }>({
  label,
  count,
  rowHeight,
  start,
  rows,
  scrollerRef,
  children,
}: VirtualListProps<Item>) {
  return (
    <div ref={scrollerRef} className={classes.scroller}>
      <ul className={classes.rows} style={{ height: count * rowHeight }} aria-label={label}>
        {rows.map((item, offset) => {
          const index = start + offset;

          return (
            <li
              key={item?.id ?? `waiting-${index}`}
              className={classes.row}
              style={{ top: index * rowHeight, height: rowHeight }}
              aria-setsize={count}
              aria-posinset={index + 1}>
              {item ? children(item) : <div className={classes.waiting} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
