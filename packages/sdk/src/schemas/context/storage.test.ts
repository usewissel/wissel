import { describe, expect, it } from 'vitest';

import {
  jsonValueSchema,
  MAX_STORAGE_VALUE_BYTES,
  storageEntryBytes,
  storageKeySchema,
  storageValueSchema,
} from './storage.js';

/** `inner` inside `depth` arrays, one within another. */
function nested(depth: number, inner: unknown = 0): unknown {
  let value = inner;

  for (let level = 0; level < depth; level += 1) {
    value = [value];
  }

  return value;
}

function messages(value: unknown): string[] {
  return storageValueSchema.safeParse(value).error?.issues.map((issue) => issue.message) ?? [];
}

describe('storageKeySchema', () => {
  it('accepts any text of 1 to 200 characters', () => {
    expect(storageKeySchema.safeParse('offered/playlist-1').success).toBe(true);
    expect(storageKeySchema.safeParse('😀 seen').success).toBe(true);
    expect(storageKeySchema.safeParse('k'.repeat(200)).success).toBe(true);
    expect(storageKeySchema.safeParse('').success).toBe(false);
    expect(storageKeySchema.safeParse('k'.repeat(201)).success).toBe(false);
  });

  it('refuses a key with a lone surrogate, which UTF-8 cannot keep', () => {
    expect(storageKeySchema.safeParse('seen-\ud83d').error?.issues).toMatchObject([
      { message: 'A key holds no lone surrogate' },
    ]);
    expect(storageKeySchema.safeParse('\ude00').success).toBe(false);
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

describe('storageValueSchema', () => {
  it.each([null, true, 0, 'text', [1, 'a', null], { seen: ['a', 'b'], nested: { ok: true } }])(
    'accepts %j',
    (value) => {
      expect(storageValueSchema.parse(value)).toEqual(value);
    }
  );

  it.each([undefined, NaN, new Date(0), { a: undefined }])('refuses %j, which is not JSON', (value) => {
    expect(storageValueSchema.safeParse(value).success).toBe(false);
  });

  it('accepts arrays and objects nested 100 levels, and refuses one more', () => {
    expect(storageValueSchema.safeParse(nested(99, { a: 1 })).success).toBe(true);
    expect(messages(nested(100, { a: 1 }))).toEqual(['A value nests at most 100 levels of arrays and objects']);
  });

  it('refuses a value nested far deeper than the parse of JSON could follow, without throwing', () => {
    expect(messages(nested(100_000))).toEqual(['A value nests at most 100 levels of arrays and objects']);
  });

  it('refuses a value that holds itself', () => {
    const value: Record<string, unknown> = { name: 'loop' };

    value.self = value;

    expect(messages(value)).toEqual(['A value nests at most 100 levels of arrays and objects']);
  });

  it('refuses a value that holds one value in more places than 1 MiB of JSON has room for, before it is written', () => {
    let value: unknown = 0;

    for (let level = 0; level < 60; level += 1) {
      value = [value, value];
    }

    expect(messages(value)).toEqual(['A value holds at most 1 MiB written as JSON']);
  });

  it('accepts a value of 1 MiB written as JSON, counted in bytes of UTF-8, and refuses one byte more', () => {
    const text = 'a'.repeat(MAX_STORAGE_VALUE_BYTES - 2);

    expect(storageValueSchema.safeParse(text).success).toBe(true);
    expect(messages(`${text}a`)).toEqual(['A value holds at most 1 MiB written as JSON']);
    expect(messages('я'.repeat((MAX_STORAGE_VALUE_BYTES - 2) / 2 + 1))).toEqual([
      'A value holds at most 1 MiB written as JSON',
    ]);
  });
});

describe('storageEntryBytes', () => {
  it('counts the key and the value written as JSON, in bytes of UTF-8', () => {
    expect(storageEntryBytes('k', 0)).toBe(2);
    expect(storageEntryBytes('ключ', { a: 'я' })).toBe(8 + 10);
  });
});
