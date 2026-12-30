import { describe, expect, it } from 'vitest';

import { pagesOfRows, pagesToAsk, rowsOf, withPage } from './list-pages';
import type { HeldPage } from './list-pages';

/** The items numbered `from` up to `to`, not included. */
function items(from: number, to: number): { id: number }[] {
  return Array.from({ length: to - from }, (_, index) => ({ id: from + index }));
}

describe('pagesOfRows', () => {
  it('gives the pages that hold the rows, whole or in part', () => {
    expect(pagesOfRows(0, 50)).toEqual([0]);
    expect(pagesOfRows(0, 51)).toEqual([0, 1]);
    expect(pagesOfRows(49, 101)).toEqual([0, 1, 2]);
    expect(pagesOfRows(120, 130, 10)).toEqual([12]);
  });

  it('gives no page for no rows', () => {
    expect(pagesOfRows(0, 0)).toEqual([]);
    expect(pagesOfRows(10, 5)).toEqual([]);
  });
});

describe('pagesToAsk', () => {
  it('asks for the pages not asked for at the change of the list yet', () => {
    const asked = new Map([
      [0, 3],
      [1, 2],
    ]);

    expect(pagesToAsk([0, 1, 2], asked, 3)).toEqual([1, 2]);
    expect(pagesToAsk([0, 1], asked, 4)).toEqual([0, 1]);
    expect(pagesToAsk([0], asked, 2)).toEqual([]);
  });
});

describe('withPage', () => {
  it('holds an answer in place of what it holds of the page from an earlier change', () => {
    const held = new Map([[0, { changes: 1, items: items(1, 3) }]]);
    const answer = { changes: 2, items: items(2, 4) };

    expect(withPage(held, 0, answer)).toEqual(new Map([[0, answer]]));
    expect(withPage(held, 1, answer)).toEqual(new Map([...held, [1, answer]]));
    expect(held).toEqual(new Map([[0, { changes: 1, items: items(1, 3) }]]));
  });

  it('drops an answer that one from as late a change has overtaken', () => {
    const held = new Map([[0, { changes: 3, items: items(1, 3) }]]);

    expect(withPage(held, 0, { changes: 2, items: [] })).toBe(held);
    expect(withPage(held, 0, { changes: 3, items: [] })).toBe(held);
  });
});

describe('rowsOf', () => {
  const held = new Map<number, HeldPage<{ id: number }>>([
    [0, { changes: 1, items: items(1, 11) }],
    [2, { changes: 1, items: items(21, 26) }],
  ]);

  it('gives the rows of the pages held, and none where a page is not held', () => {
    expect(rowsOf(held, 8, 12, 10)).toEqual([{ id: 9 }, { id: 10 }, undefined, undefined]);
    expect(rowsOf(held, 20, 27, 10)).toEqual([...items(21, 26), undefined, undefined]);
    expect(rowsOf(held, 5, 5, 10)).toEqual([]);
  });

  it('gives no row for an item among the rows before it already', () => {
    const shifted = new Map([
      [0, { changes: 2, items: items(2, 12) }],
      [1, { changes: 1, items: items(11, 21) }],
    ]);

    expect(rowsOf(shifted, 8, 12, 10)).toEqual([{ id: 10 }, { id: 11 }, undefined, { id: 12 }]);
  });
});
