import { useEffect, useState } from 'react';

import { rowsInView, rowsToDraw } from './visible-range';
import type { RowsInView } from './visible-range';

/** The rows of a list to draw, from `start` up to `end`, not included, and the ref of the element that scrolls them. */
export interface VisibleRows {
  scrollerRef: (element: HTMLDivElement | null) => void;
  start: number;
  end: number;
}

/**
 * The rows to draw of a list of `count` rows `rowHeight` high, scrolled by the element `scrollerRef` is given: those in
 * view and a few more on either side, measured again as the element scrolls or changes its size, and rendered again
 * only once a row comes into view or goes out of it.
 */
export function useVisibleRange(count: number, rowHeight: number): VisibleRows {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [inView, setInView] = useState<RowsInView>({ first: 0, shown: 0 });

  useEffect(() => {
    if (!scroller) {
      return;
    }

    const measure = () => {
      const measured = rowsInView(scroller.scrollTop, scroller.clientHeight, rowHeight);

      setInView((current) =>
        current.first === measured.first && current.shown === measured.shown ? current : measured
      );
    };
    const observer = new ResizeObserver(measure);

    observer.observe(scroller);
    scroller.addEventListener('scroll', measure, { passive: true });

    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', measure);
    };
  }, [scroller, rowHeight]);

  return { scrollerRef: setScroller, ...rowsToDraw(inView, count) };
}
