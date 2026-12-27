import type { DatabaseSync } from 'node:sqlite';
import { MAX_STORAGE_BYTES, MAX_STORAGE_KEYS } from '@wissel/sdk/schemas';
import { describe, expect, it } from 'vitest';

import { openDatabase } from '../storage';

import { createPluginStorage } from './plugin-storage';

const ARCHIVE = 'example.archive';

const GALLERY = 'example.gallery';

/** The host's database, with the plugins `ids` installed. */
function databaseWith(...ids: string[]): DatabaseSync {
  const database = openDatabase(':memory:');

  for (const id of ids) {
    database
      .prepare(
        `INSERT INTO plugins (id, version, source, path, enabled, granted_permissions)
         VALUES (:id, '1.0.0', 'folder', '/plugins', 1, '{}')`
      )
      .run({ id });
  }

  return database;
}

describe('createPluginStorage', () => {
  it('keeps a JSON value under each key of each plugin, in place of the value there', () => {
    const storage = createPluginStorage({ database: databaseWith(ARCHIVE, GALLERY) });
    const offered = { seen: ['a', 'b'], at: 1.5, done: null, title: 'Фильм 😀' };

    storage.set(ARCHIVE, 'offered', offered);
    storage.set(GALLERY, 'offered', 'other');
    storage.set(ARCHIVE, 'count', 1);
    storage.set(ARCHIVE, 'count', 2);

    expect(storage.get(ARCHIVE, 'offered')).toEqual(offered);
    expect(storage.get(ARCHIVE, 'count')).toBe(2);
    expect(storage.get(GALLERY, 'offered')).toBe('other');
    expect(storage.get(ARCHIVE, 'missing')).toBeUndefined();
    expect(storage.get(ARCHIVE, 'OFFERED')).toBeUndefined();
  });

  it('deletes the value under a key, and lets a key without one be', () => {
    const storage = createPluginStorage({ database: databaseWith(ARCHIVE) });

    storage.set(ARCHIVE, 'offered', ['a']);
    storage.delete(ARCHIVE, 'offered');
    storage.delete(ARCHIVE, 'missing');

    expect(storage.get(ARCHIVE, 'offered')).toBeUndefined();
    expect(storage.keys(ARCHIVE)).toEqual([]);
  });

  it("lists a plugin's keys in the order of their code points", () => {
    const storage = createPluginStorage({ database: databaseWith(ARCHIVE, GALLERY) });

    for (const key of ['b', '😀', '\uffff', 'a', 'B']) {
      storage.set(ARCHIVE, key, 0);
    }

    storage.set(GALLERY, 'c', 0);

    expect(storage.keys(ARCHIVE)).toEqual(['B', 'a', 'b', '\uffff', '😀']);
    expect(storage.keys(GALLERY)).toEqual(['c']);
  });

  it('refuses a value under one key more than the storage of a plugin holds, as too-large', () => {
    const database = databaseWith(ARCHIVE, GALLERY);
    const storage = createPluginStorage({ database });

    database
      .prepare(
        `WITH RECURSIVE n (i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < :last)
         INSERT INTO plugin_storage (plugin_id, key, value) SELECT :plugin, 'k' || i, '0' FROM n`
      )
      .run({ plugin: ARCHIVE, last: MAX_STORAGE_KEYS - 1 });
    storage.set(ARCHIVE, 'k0', 1);

    expect(() => storage.set(ARCHIVE, 'more', 1)).toThrow(
      expect.objectContaining({
        name: 'HostError',
        code: 'too-large',
        message: "ctx.storage.set was refused: the plugin's storage holds at most 10000 keys",
      })
    );
    expect(storage.get(ARCHIVE, 'k0')).toBe(1);
    expect(storage.get(ARCHIVE, 'more')).toBeUndefined();

    storage.set(GALLERY, 'more', 1);

    expect(storage.get(GALLERY, 'more')).toBe(1);
  });

  it('refuses a value that would take the storage past 10 MiB in UTF-8, counting the value it replaces, as too-large', () => {
    const database = databaseWith(ARCHIVE);
    const storage = createPluginStorage({ database });
    const room = 10;

    database
      .prepare("INSERT INTO plugin_storage (plugin_id, key, value) VALUES (:plugin, 'big', :value)")
      .run({ plugin: ARCHIVE, value: JSON.stringify('x'.repeat(MAX_STORAGE_BYTES - 'big'.length - 2 - room)) });
    storage.set(ARCHIVE, 'k', 'abcdefg');
    storage.set(ARCHIVE, 'k', 'абв');

    expect(() => storage.set(ARCHIVE, 'k', 'абвг')).toThrow(
      expect.objectContaining({
        name: 'HostError',
        code: 'too-large',
        message:
          "ctx.storage.set was refused: the plugin's storage holds at most 10 MiB of keys and values written as JSON",
      })
    );
    expect(storage.get(ARCHIVE, 'k')).toBe('абв');
  });

  it('keeps nothing of a plugin once it is removed', () => {
    const database = databaseWith(ARCHIVE);
    const storage = createPluginStorage({ database });

    storage.set(ARCHIVE, 'offered', ['a']);
    database.prepare('DELETE FROM plugins WHERE id = :id').run({ id: ARCHIVE });

    expect(storage.keys(ARCHIVE)).toEqual([]);
  });
});
