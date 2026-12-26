import type { Migration } from '../migrate';

/**
 * The answers the user asked the picker to remember, one row per plugin and question. A plugin's rows go with it when
 * it is removed.
 */
export const rememberedChoices: Migration = {
  name: 'remembered-choices',
  sql: `
    CREATE TABLE remembered_choices (
      plugin_id TEXT NOT NULL REFERENCES plugins (id) ON DELETE CASCADE,
      -- the rememberAs of the plugin's request: the question the answer is remembered under
      remember_as TEXT NOT NULL,
      -- the id of the option the user chose
      option_id TEXT NOT NULL,
      -- the label of that option when the user chose it
      label TEXT NOT NULL,
      PRIMARY KEY (plugin_id, remember_as)
    ) STRICT
  `,
};
