import * as z from 'zod';

/** The most bytes a value of the plugin's storage holds, written as JSON and encoded in UTF-8: 1 MiB. */
export const MAX_STORAGE_VALUE_BYTES = 2 ** 20;

/** The most levels of arrays and objects a value of the plugin's storage nests. */
export const MAX_STORAGE_VALUE_DEPTH = 100;

/**
 * The most bytes the plugin's storage holds in all, its keys and its values written as JSON, encoded in UTF-8: 10 MiB.
 * A value that would take it past that is refused as `too-large`.
 */
export const MAX_STORAGE_BYTES = 10 * 2 ** 20;

/** The most keys the plugin's storage holds. A value under one more key is refused as `too-large`. */
export const MAX_STORAGE_KEYS = 10_000;

const TOO_DEEP = `A value nests at most ${MAX_STORAGE_VALUE_DEPTH} levels of arrays and objects`;

const TOO_LARGE = 'A value holds at most 1 MiB written as JSON';

const encoder = new TextEncoder();

/**
 * The key of a value in the plugin's storage: from 1 to 200 characters, with no lone surrogate, which text encoded in
 * UTF-8 cannot keep.
 */
export const storageKeySchema = z
  .string()
  .min(1)
  .max(200)
  .refine((key) => !/\p{Cs}/u.test(key), 'A key holds no lone surrogate');

/** A value the plugin keeps in its storage: JSON, so it reads back as it was written. */
export const jsonValueSchema = z.json();

/**
 * A value the plugin passes to keep in its storage (`ctx.storage.set`): JSON that nests at most
 * `MAX_STORAGE_VALUE_DEPTH` levels of arrays and objects and holds at most `MAX_STORAGE_VALUE_BYTES` once written. Its
 * shape is checked before it is parsed as JSON, without recursion and in a number of steps the limit bounds, so that
 * no value a plugin sends makes the parse overflow the stack or run without end.
 */
export const storageValueSchema = z
  .unknown()
  .superRefine((value, ctx) => {
    const problem = shapeProblem(value);

    if (problem) {
      ctx.addIssue({ code: 'custom', message: problem });
    }
  })
  .pipe(jsonValueSchema)
  .refine((value) => utf8Length(JSON.stringify(value)) <= MAX_STORAGE_VALUE_BYTES, TOO_LARGE);

/** The bytes `value` under `key` takes in the plugin's storage: the key and the value written as JSON, in UTF-8. */
export function storageEntryBytes(key: string, value: JsonValue): number {
  return utf8Length(key) + utf8Length(JSON.stringify(value));
}

/**
 * What keeps `value` from being parsed as a value of the storage, found without recursion: arrays and objects nested
 * past `MAX_STORAGE_VALUE_DEPTH`, as in a value that holds itself; or more values than `MAX_STORAGE_VALUE_BYTES` of
 * JSON can hold, each taking a byte at least, which a value held in many places comes to. A value held in several
 * places counts in each, as JSON writes it in each.
 */
function shapeProblem(value: unknown): string | undefined {
  const pending = [{ value, depth: 0 }];
  let count = 1;

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (typeof next.value === 'object' && next.value !== null) {
      const depth = next.depth + 1;

      if (depth > MAX_STORAGE_VALUE_DEPTH) {
        return TOO_DEEP;
      }

      const children = Object.values(next.value);

      count += children.length;

      if (count > MAX_STORAGE_VALUE_BYTES) {
        return TOO_LARGE;
      }

      for (const child of children) {
        pending.push({ value: child, depth });
      }
    }
  }

  return undefined;
}

function utf8Length(text: string): number {
  return encoder.encode(text).byteLength;
}

export type JsonValue = z.infer<typeof jsonValueSchema>;
