import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import { migrate } from './migrate';
import type { Migration } from './migrate';

const items: Migration = { name: 'items', sql: 'CREATE TABLE items (id INTEGER NOT NULL PRIMARY KEY) STRICT' };
const labels: Migration = { name: 'labels', sql: 'ALTER TABLE items ADD COLUMN label TEXT' };
const broken: Migration = {
  name: 'broken',
  sql: 'CREATE TABLE tags (id INTEGER NOT NULL PRIMARY KEY) STRICT; INSERT INTO missing VALUES (1)',
};

function versionOf(database: DatabaseSync): number {
  const { user_version: version } = database.prepare('PRAGMA user_version').get() as { user_version: number };

  return version;
}

function namesOf(database: DatabaseSync, sql: string): string[] {
  return database
    .prepare(sql)
    .all()
    .map((row) => row.name as string);
}

function tablesOf(database: DatabaseSync): string[] {
  return namesOf(database, "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name");
}

describe('migrate', () => {
  it('runs every migration on a new database and keeps the version of the last one', () => {
    const database = new DatabaseSync(':memory:');

    migrate(database, [items, labels]);

    expect(versionOf(database)).toBe(2);
    expect(tablesOf(database)).toEqual(['items']);
    expect(namesOf(database, 'PRAGMA table_info(items)')).toEqual(['id', 'label']);
  });

  it('runs only the migrations that the database has not run yet', () => {
    const database = new DatabaseSync(':memory:');

    migrate(database, [items]);
    migrate(database, [items, labels]);

    expect(versionOf(database)).toBe(2);
    expect(namesOf(database, 'PRAGMA table_info(items)')).toEqual(['id', 'label']);
  });

  it('changes nothing in a database that is up to date', () => {
    const database = new DatabaseSync(':memory:');

    migrate(database, [items, labels]);
    migrate(database, [items, labels]);

    expect(versionOf(database)).toBe(2);
  });

  it('rolls a migration that fails back whole and keeps the migrations before it', () => {
    const database = new DatabaseSync(':memory:');

    expect(() => migrate(database, [items, broken])).toThrow('Migration 2, broken, failed');
    expect(versionOf(database)).toBe(1);
    expect(tablesOf(database)).toEqual(['items']);
    expect(database.isTransaction).toBe(false);
  });

  it('refuses a database at a version above its last migration and leaves it as it is', () => {
    const database = new DatabaseSync(':memory:');

    database.exec('PRAGMA user_version = 3');

    expect(() => migrate(database, [items, labels])).toThrow(
      'The database is at version 3, and this version of Wissel knows versions up to 2'
    );
    expect(versionOf(database)).toBe(3);
    expect(tablesOf(database)).toEqual([]);
  });
});
