import type { DatabaseSync } from 'node:sqlite';
import { createHostError } from '@wissel/sdk';
import type { JsonValue } from '@wissel/sdk';
import { MAX_STORAGE_BYTES, MAX_STORAGE_KEYS } from '@wissel/sdk/schemas';

/**
 * The plugins' own storage (`ctx.storage`): keys and JSON values of each plugin, kept across runs and updates and
 * deleted with the plugin. Keys and values come parsed against the contract's schemas.
 */
export interface PluginStorage {
  /** The value the plugin `plugin` keeps under `key`, or `undefined` if there is none. */
  get(plugin: string, key: string): JsonValue | undefined;
  /**
   * Keeps `value` under `key` for the plugin `plugin`, in place of the value there. Throws a `HostError` of the code
   * `too-large`, and keeps nothing, when the plugin's storage would then hold more than `MAX_STORAGE_KEYS` keys or
   * more than `MAX_STORAGE_BYTES` of keys and values written as JSON.
   */
  set(plugin: string, key: string, value: JsonValue): void;
  /** Deletes the value the plugin `plugin` keeps under `key`, if there is one. */
  delete(plugin: string, key: string): void;
  /** The keys of the plugin `plugin` that hold a value, in the order of their code points. */
  keys(plugin: string): string[];
}

export interface PluginStorageOptions {
  database: DatabaseSync;
}

/** Keeps the plugins' storage in `database`, each call in one statement that writes. */
export function createPluginStorage({ database }: PluginStorageOptions): PluginStorage {
  return {
    get(plugin, key) {
      const row = database
        .prepare('SELECT value FROM plugin_storage WHERE plugin_id = :plugin AND key = :key')
        .get({ plugin, key }) as { value: string } | undefined;

      return row === undefined ? undefined : (JSON.parse(row.value) as JsonValue);
    },
    set(plugin, key, value) {
      const text = JSON.stringify(value);
      const others = database
        .prepare(
          `SELECT count(*) AS keys, coalesce(sum(octet_length(key) + octet_length(value)), 0) AS bytes
           FROM plugin_storage WHERE plugin_id = :plugin AND key <> :key`
        )
        .get({ plugin, key }) as { keys: number; bytes: number };

      if (others.keys >= MAX_STORAGE_KEYS) {
        throw createHostError({
          code: 'too-large',
          message: `ctx.storage.set was refused: the plugin's storage holds at most ${MAX_STORAGE_KEYS} keys`,
        });
      }

      if (others.bytes + Buffer.byteLength(key) + Buffer.byteLength(text) > MAX_STORAGE_BYTES) {
        throw createHostError({
          code: 'too-large',
          message:
            "ctx.storage.set was refused: the plugin's storage holds at most 10 MiB of keys and values written as JSON",
        });
      }

      database
        .prepare(
          `INSERT INTO plugin_storage (plugin_id, key, value) VALUES (:plugin, :key, :text)
           ON CONFLICT (plugin_id, key) DO UPDATE SET value = excluded.value`
        )
        .run({ plugin, key, text });
    },
    delete(plugin, key) {
      database.prepare('DELETE FROM plugin_storage WHERE plugin_id = :plugin AND key = :key').run({ plugin, key });
    },
    keys(plugin) {
      return database
        .prepare('SELECT key FROM plugin_storage WHERE plugin_id = :plugin ORDER BY key')
        .all({ plugin })
        .map((row) => row.key as string);
    },
  };
}
