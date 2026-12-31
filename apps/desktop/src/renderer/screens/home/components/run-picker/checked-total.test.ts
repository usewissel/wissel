import { describe, expect, it } from 'vitest';

import { checkedTotal } from './checked-total';

const options = [{ id: 'road', size: 250_000_000 }, { id: 'calm', size: 0 }, { id: 'old' }, { id: 'new', size: 1_000 }];

describe('checkedTotal', () => {
  it('counts the options checked and sums their sizes, the size of 0 bytes included', () => {
    expect(checkedTotal(options, new Set(['road', 'calm', 'new']))).toEqual({
      count: 3,
      size: { bytes: 250_001_000, complete: true },
    });
  });

  it('tells a sum of some of the options checked as not complete', () => {
    expect(checkedTotal(options, new Set(['road', 'old']))).toEqual({
      count: 2,
      size: { bytes: 250_000_000, complete: false },
    });
  });

  it('gives no size when none of the options checked has one', () => {
    expect(checkedTotal(options, new Set(['old']))).toEqual({ count: 1 });
  });

  it('gives no size when no option is checked, and counts no id that is not among the options', () => {
    expect(checkedTotal(options, new Set())).toEqual({ count: 0 });
    expect(checkedTotal(options, new Set(['gone']))).toEqual({ count: 0 });
  });
});
