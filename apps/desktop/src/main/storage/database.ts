import { DatabaseSync } from 'node:sqlite';

import { migrate } from './migrate';
import { migrations } from './migrations';

/**
 * Opens the host's database in `file`, creating it if there is none, in WAL mode and with foreign keys enforced, and
 * brings it to the version of the host's last migration.
 */
export function openDatabase(file: string): DatabaseSync {
  const database = new DatabaseSync(file);

  database.exec('PRAGMA journal_mode = WAL');
  migrate(database, migrations);

  return database;
}
