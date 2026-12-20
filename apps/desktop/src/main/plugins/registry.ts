import type { DatabaseSync } from 'node:sqlite';
import type { Manifest } from '@wissel/sdk';
import { manifestSchema } from '@wissel/sdk/schemas';

export type Permissions = Manifest['permissions'];

/** An installed plugin as the host's database keeps it. */
export interface PluginRecord {
  id: string;
  /** The version the user last agreed to. */
  version: string;
  source: 'archive' | 'folder';
  /**
   * For an archive, the name of its unpacked copy in the plugin's folder in the host's data; for a folder, its
   * absolute path.
   */
  path: string;
  enabled: boolean;
  /** The permissions of the manifest the user last agreed to. */
  grantedPermissions: Permissions;
}

interface PluginRow {
  id: string;
  version: string;
  source: 'archive' | 'folder';
  path: string;
  enabled: number;
  granted_permissions: string;
}

/** The installed plugins, in the order they were first installed. */
export function listPlugins(database: DatabaseSync): PluginRecord[] {
  const rows = database
    .prepare('SELECT id, version, source, path, enabled, granted_permissions FROM plugins ORDER BY rowid')
    .all() as unknown as PluginRow[];

  return rows.map((row) => ({
    id: row.id,
    version: row.version,
    source: row.source,
    path: row.path,
    enabled: row.enabled === 1,
    grantedPermissions: manifestSchema.shape.permissions.parse(JSON.parse(row.granted_permissions)),
  }));
}

/** Keeps `plugin`, in place of the record of its id if there is one, which keeps its place in the order. */
export function savePlugin(database: DatabaseSync, plugin: PluginRecord): void {
  database
    .prepare(
      `INSERT INTO plugins (id, version, source, path, enabled, granted_permissions)
       VALUES (:id, :version, :source, :path, :enabled, :grantedPermissions)
       ON CONFLICT (id) DO UPDATE SET
         version = excluded.version,
         source = excluded.source,
         path = excluded.path,
         enabled = excluded.enabled,
         granted_permissions = excluded.granted_permissions`
    )
    .run({
      id: plugin.id,
      version: plugin.version,
      source: plugin.source,
      path: plugin.path,
      enabled: plugin.enabled ? 1 : 0,
      grantedPermissions: JSON.stringify(plugin.grantedPermissions),
    });
}

export function setPluginEnabled(database: DatabaseSync, id: string, enabled: boolean): void {
  database.prepare('UPDATE plugins SET enabled = :enabled WHERE id = :id').run({ id, enabled: enabled ? 1 : 0 });
}

export function deletePlugin(database: DatabaseSync, id: string): void {
  database.prepare('DELETE FROM plugins WHERE id = :id').run({ id });
}
