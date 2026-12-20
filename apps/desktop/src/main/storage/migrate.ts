import type { DatabaseSync } from 'node:sqlite';

/** A change to the schema of the host's database: the statements in `sql`, under `name`. */
export interface Migration {
  name: string;
  sql: string;
}

/**
 * Brings `database` to the version of the last of `migrations`, whose n-th one brings it to version n. Each migration
 * it has not run yet runs in a transaction of its own, together with the new version in `PRAGMA user_version`, so a
 * migration that fails leaves the database as the one before it left it. Throws if the database's version is above
 * the last migration's, as it is for a database that a later version of Wissel wrote.
 */
export function migrate(database: DatabaseSync, migrations: readonly Migration[]): void {
  const version = userVersion(database);

  if (version > migrations.length) {
    throw new Error(
      `The database is at version ${version}, and this version of Wissel knows versions up to ${migrations.length}`
    );
  }

  migrations.slice(version).forEach((migration, index) => {
    const target = version + index + 1;

    database.exec('BEGIN');

    try {
      database.exec(migration.sql);
      database.exec(`PRAGMA user_version = ${target}`);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw new Error(`Migration ${target}, ${migration.name}, failed`, { cause: error });
    }
  });
}

function userVersion(database: DatabaseSync): number {
  const { user_version: version } = database.prepare('PRAGMA user_version').get() as { user_version: number };

  return version;
}
