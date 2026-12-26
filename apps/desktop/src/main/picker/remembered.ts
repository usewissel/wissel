import type { DatabaseSync } from 'node:sqlite';

/** An answer the user asked the picker to remember for a plugin, as the host's database keeps it. */
export interface RememberedChoice {
  plugin: string;
  /** The question the answer is remembered under: the `rememberAs` of the plugin's request. */
  rememberAs: string;
  /** The id of the option the user chose. */
  optionId: string;
  /** The label of that option when the user chose it. */
  label: string;
}

interface RememberedChoiceRow {
  plugin_id: string;
  remember_as: string;
  option_id: string;
  label: string;
}

/** The remembered choices of every plugin, in the order they were first remembered. */
export function listRememberedChoices(database: DatabaseSync): RememberedChoice[] {
  const rows = database
    .prepare('SELECT plugin_id, remember_as, option_id, label FROM remembered_choices ORDER BY rowid')
    .all() as unknown as RememberedChoiceRow[];

  return rows.map((row) => ({
    plugin: row.plugin_id,
    rememberAs: row.remember_as,
    optionId: row.option_id,
    label: row.label,
  }));
}

/** The id of the option remembered for the plugin `plugin` under `rememberAs`, if there is one. */
export function rememberedOption(database: DatabaseSync, plugin: string, rememberAs: string): string | undefined {
  const row = database
    .prepare('SELECT option_id FROM remembered_choices WHERE plugin_id = :plugin AND remember_as = :rememberAs')
    .get({ plugin, rememberAs }) as { option_id: string } | undefined;

  return row?.option_id;
}

/**
 * Keeps `choice`, in place of the choice remembered for its plugin under the same question if there is one, which
 * keeps its place in the order.
 */
export function saveRememberedChoice(database: DatabaseSync, choice: RememberedChoice): void {
  database
    .prepare(
      `INSERT INTO remembered_choices (plugin_id, remember_as, option_id, label)
       VALUES (:plugin, :rememberAs, :optionId, :label)
       ON CONFLICT (plugin_id, remember_as) DO UPDATE SET
         option_id = excluded.option_id,
         label = excluded.label`
    )
    .run({ ...choice });
}

/** Forgets the choice remembered for the plugin `plugin` under `rememberAs`, if there is one. */
export function deleteRememberedChoice(database: DatabaseSync, plugin: string, rememberAs: string): void {
  database
    .prepare('DELETE FROM remembered_choices WHERE plugin_id = :plugin AND remember_as = :rememberAs')
    .run({ plugin, rememberAs });
}
