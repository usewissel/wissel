import { describe, expect, it } from 'vitest';

import { rowsInView, rowsToDraw } from './visible-range';

describe('rowsInView', () => {
  it('gives the rows in view, those cut at an edge included', () => {
    expect(rowsInView(0, 400, 80)).toEqual({ first: 0, shown: 5 });
    expect(rowsInView(100, 400, 80)).toEqual({ first: 1, shown: 6 });
    expect(rowsInView(160, 400, 80)).toEqual({ first: 2, shown: 5 });
  });

  it('gives no row in view of a list not measured yet', () => {
    expect(rowsInView(0, 0, 80)).toEqual({ first: 0, shown: 0 });
  });
});

describe('rowsToDraw', () => {
  it('draws the rows in view and as many more on either side as it overscans', () => {
    expect(rowsToDraw({ first: 50, shown: 6 }, 10_000, 10)).toEqual({ start: 40, end: 66 });
  });

  it('draws no row before the first or past the last', () => {
    expect(rowsToDraw({ first: 3, shown: 6 }, 10_000, 10)).toEqual({ start: 0, end: 19 });
    expect(rowsToDraw({ first: 95, shown: 6 }, 100, 10)).toEqual({ start: 85, end: 100 });
    expect(rowsToDraw({ first: 0, shown: 6 }, 0, 10)).toEqual({ start: 0, end: 0 });
  });

  it('draws the rows at the end of a list that shrank below where it was scrolled', () => {
    expect(rowsToDraw({ first: 500, shown: 6 }, 120, 10)).toEqual({ start: 120, end: 120 });
  });
});
