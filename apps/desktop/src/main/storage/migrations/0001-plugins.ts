import type { Migration } from '../migrate';

/** The installed plugins, one row per plugin id. */
export const plugins: Migration = {
  name: 'plugins',
  sql: `
    CREATE TABLE plugins (
      id TEXT NOT NULL PRIMARY KEY,
      -- the version the user last agreed to
      version TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('archive', 'folder')),
      -- for an archive, the name of its unpacked copy in the plugin's folder in the host's data;
      -- for a folder, its absolute path
      path TEXT NOT NULL,
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      -- the permissions of the manifest the user last agreed to, as JSON
      granted_permissions TEXT NOT NULL CHECK (json_valid(granted_permissions))
    ) STRICT
  `,
};
