import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { pluginPartition, removeSessionsLeft } from './partitions';

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wissel-partitions-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('pluginPartition', () => {
  it("names a persistent partition after the plugin's id", () => {
    expect(pluginPartition('example.hello')).toBe('persist:plugin.example.hello');
  });
});

describe('removeSessionsLeft', () => {
  it('deletes the folders of the sessions of plugins no longer installed, and keeps every other folder', async () => {
    for (const name of ['plugin.example.hello', 'plugin.example.gone', 'experiment']) {
      await mkdir(join(folder, name, 'Local Storage'), { recursive: true });
      await writeFile(join(folder, name, 'Cookies'), '');
    }

    await removeSessionsLeft(folder, new Set(['example.hello']));

    expect((await readdir(folder)).sort()).toEqual(['experiment', 'plugin.example.hello']);
  });

  it('does nothing when there is no folder of partitions yet', async () => {
    await expect(removeSessionsLeft(join(folder, 'Partitions'), new Set())).resolves.toBeUndefined();
  });
});
