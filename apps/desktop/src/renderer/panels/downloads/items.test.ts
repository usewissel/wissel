import { describe, expect, it } from 'vitest';

import { withNotice } from './items';

describe('withNotice', () => {
  it('keeps a notice about an item in place of the one before, and forgets it with null', () => {
    const notices = new Map([[1, 'one']]);

    expect(withNotice(notices, 2, 'two')).toEqual(
      new Map([
        [1, 'one'],
        [2, 'two'],
      ])
    );
    expect(withNotice(notices, 1, 'again')).toEqual(new Map([[1, 'again']]));
    expect(withNotice(notices, 1, null)).toEqual(new Map());
    expect(notices).toEqual(new Map([[1, 'one']]));
  });
});
