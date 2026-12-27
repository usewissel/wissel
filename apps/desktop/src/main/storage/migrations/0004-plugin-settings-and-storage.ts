import type { Migration } from '../migrate';

/**
 * The values the user saved for the settings of each plugin, and the plugin's own storage, one row per plugin and key.
 * A plugin's rows stay while it is updated, read again or switched off, and go with it when it is removed.
 */
export const pluginSettingsAndStorage: Migration = {
  name: 'plugin-settings-and-storage',
  sql: `
    CREATE TABLE plugin_settings (
      plugin_id TEXT NOT NULL REFERENCES plugins (id) ON DELETE CASCADE,
      -- the key of the setting in the plugin's manifest
      key TEXT NOT NULL,
      -- the value the user saved, as JSON: a string, a number or a boolean; kept, unused, while an update of the
      -- plugin leaves the setting not taking it
      value TEXT NOT NULL CHECK (json_valid(value)),
      PRIMARY KEY (plugin_id, key)
    ) STRICT;

    CREATE TABLE plugin_storage (
      plugin_id TEXT NOT NULL REFERENCES plugins (id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      -- the value the plugin kept under the key, as JSON
      value TEXT NOT NULL CHECK (json_valid(value)),
      PRIMARY KEY (plugin_id, key)
    ) STRICT;
  `,
};
