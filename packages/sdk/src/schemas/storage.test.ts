import { describe, expect, it } from 'vitest';

import { jsonValueSchema, storageKeySchema } from './storage.js';

describe('storageKeySchema', () => {
  it('accepts any text, and refuses an empty key', () => {
    expect(storageKeySchema.safeParse('offered/playlist-1').success).toBe(true);
    expect(storageKeySchema.safeParse('').success).toBe(false);
  });
});

describe('jsonValueSchema', () => {
  it.each([null, true, 0, -1.5, '', 'text', [], [1, 'a', null], {}, { seen: ['a', 'b'], at: 1, nested: { ok: true } }])(
    'accepts %j',
    (value) => {
      expect(jsonValueSchema.parse(value)).toEqual(value);
    }
  );

  it.each([
    ['undefined', undefined],
    ['a function', () => 1],
    ['a symbol', Symbol('x')],
    ['a bigint', 1n],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['a date', new Date(0)],
    ['a map', new Map([['a', 1]])],
    ['a set', new Set([1])],
    ['bytes', new Uint8Array([1])],
    [
      'an instance of a class',
      new (class Point {
        x = 1;
      })(),
    ],
    ['an undefined value inside an object', { a: undefined }],
    ['NaN inside an array', [1, NaN]],
  ])('refuses %s', (_, value) => {
    expect(jsonValueSchema.safeParse(value).success).toBe(false);
  });
});
