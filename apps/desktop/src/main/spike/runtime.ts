import { join } from 'node:path';
import { app } from 'electron';

import { attempt, report } from './report';

const SPIKE = 'runtime';

async function checkSqlite(): Promise<void> {
  const warnings: string[] = [];
  const onWarning = (warning: Error): void => {
    warnings.push(`${warning.name}: ${warning.message}`);
  };

  process.on('warning', onWarning);
  await attempt(SPIKE, 'sqlite-import', async () => {
    const sqlite = await import('node:sqlite');

    return { exports: Object.keys(sqlite) };
  });
  // Warnings are emitted on the next tick.
  await new Promise((resolve) => setImmediate(resolve));
  process.off('warning', onWarning);
  report(SPIKE, 'sqlite-import-warnings', true, warnings);

  await attempt(SPIKE, 'sqlite-memory', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(':memory:');

    db.exec('CREATE TABLE item (id INTEGER PRIMARY KEY, key TEXT NOT NULL)');
    db.prepare('INSERT INTO item (key) VALUES (?)').run('a');
    const rows = db.prepare('SELECT id, key FROM item').all();
    const version = db.prepare('SELECT sqlite_version() AS version').get();

    db.close();

    return { rows, version };
  });

  await attempt(SPIKE, 'sqlite-file-wal-reopen', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const file = join(app.getPath('userData'), 'spike.sqlite');
    const first = new DatabaseSync(file);
    const journalMode = first.prepare('PRAGMA journal_mode = WAL').get();

    first.exec('CREATE TABLE IF NOT EXISTS item (id INTEGER PRIMARY KEY, key TEXT NOT NULL)');
    first.prepare('INSERT INTO item (key) VALUES (?)').run('persisted');
    first.close();

    const second = new DatabaseSync(file);
    const rows = second.prepare('SELECT key FROM item').all();

    second.close();

    return { file, journalMode, rows };
  });

  await attempt(SPIKE, 'sqlite-10k-inserts-in-transaction', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(':memory:');

    db.exec('CREATE TABLE item (id INTEGER PRIMARY KEY, key TEXT NOT NULL)');
    const insert = db.prepare('INSERT INTO item (key) VALUES (?)');
    const started = performance.now();

    db.exec('BEGIN');
    for (let i = 0; i < 10_000; i++) {
      insert.run(`key-${i}`);
    }
    db.exec('COMMIT');
    const ms = Math.round(performance.now() - started);

    db.close();

    return { ms };
  });
}

async function checkUrlPattern(): Promise<void> {
  await attempt(SPIKE, 'urlpattern-global', () => ({ type: typeof globalThis.URLPattern }));

  await attempt(SPIKE, 'urlpattern-node-url-export', async () => {
    const url = await import('node:url');

    return { type: typeof (url as Record<string, unknown>).URLPattern };
  });

  await attempt(SPIKE, 'urlpattern-contract-example', () => {
    const pattern = new URLPattern('https://archive.org/details/*');
    const urls = [
      'https://archive.org/details/foo',
      'https://archive.org/details/foo/bar',
      'https://archive.org/details/foo?tab=reviews',
      'https://archive.org/details/foo#start',
      'https://archive.org/details/',
      'https://www.archive.org/details/foo',
      'http://archive.org/details/foo',
      'https://archive.org/search?query=foo',
    ];

    return Object.fromEntries(urls.map((url) => [url, pattern.test(url)]));
  });

  await attempt(SPIKE, 'urlpattern-invalid-pattern', () => {
    try {
      new URLPattern('https://archive.org/details/(');
    } catch (error) {
      return { throws: true, error: error instanceof Error ? error.name : String(error) };
    }

    return { throws: false };
  });
}

export async function runtime(): Promise<void> {
  report(SPIKE, 'versions', true, {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    v8: process.versions.v8,
    sqlite: (process.versions as Record<string, string | undefined>).sqlite,
  });

  await checkSqlite();
  await checkUrlPattern();
}
