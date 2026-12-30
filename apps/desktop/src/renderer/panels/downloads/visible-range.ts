/** How many rows beyond those in view a list draws on either side, so that scrolling a little shows no gap. */
export const OVERSCAN = 10;

/** The rows a list has at least partly in view: the first of them, and how many from it. */
export interface RowsInView {
  first: number;
  shown: number;
}

/** The rows in view of a list `height` high scrolled to `scrollTop`, its rows `rowHeight` high. */
export function rowsInView(scrollTop: number, height: number, rowHeight: number): RowsInView {
  const first = Math.floor(scrollTop / rowHeight);

  return { first, shown: Math.ceil((scrollTop + height) / rowHeight) - first };
}

/**
 * The rows to draw, from `start` up to `end`, not included, of a list of `count` rows with `inView` in view: those, and
 * `overscan` more on either side, as far as the list goes.
 */
export function rowsToDraw(
  { first, shown }: RowsInView,
  count: number,
  overscan = OVERSCAN
): { start: number; end: number } {
  const end = Math.min(count, first + shown + overscan);

  return { start: Math.min(Math.max(0, first - overscan), end), end };
}
