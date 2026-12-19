import { describe, expect, it } from 'vitest';

import { progressSchema } from './progress.js';

describe('progressSchema', () => {
  it.each([0, 0.5, 1])('accepts the fraction %j', (fraction) => {
    expect(progressSchema.parse({ fraction })).toEqual({ fraction });
  });

  it.each([-0.1, 1.1, NaN, Infinity, '0.5'])('refuses the fraction %j', (fraction) => {
    expect(progressSchema.safeParse({ fraction }).success).toBe(false);
  });

  it('refuses a message, which the contract does not take', () => {
    expect(progressSchema.safeParse({ fraction: 0.5, message: 'Fetching pages' }).success).toBe(false);
  });
});
