import { describe, expect, it } from 'vitest';

import { openDatabase } from '../storage';

import { deletePlugin, listPlugins, savePlugin, setPluginEnabled } from './registry';
import type { PluginRecord } from './registry';

const archive: PluginRecord = {
  id: 'example.archive',
  version: '1.2.0',
  source: 'archive',
  path: '3f6c2a1e-7b9d-4c1a-9e2f-5d8b0a4c6e1f',
  enabled: true,
  grantedPermissions: { sites: ['archive.org', '*.archive.org'], signIn: [], tools: ['ffmpeg'] },
};

const folder: PluginRecord = {
  id: 'example.gallery',
  version: '0.3.0',
  source: 'folder',
  path: '/Users/someone/code/gallery/dist',
  enabled: false,
  grantedPermissions: { sites: ['*'], signIn: [{ url: 'https://example.com/login' }], tools: [] },
};

describe('the plugins table', () => {
  it('holds no plugins in a new database', () => {
    expect(listPlugins(openDatabase(':memory:'))).toEqual([]);
  });

  it('gives back the plugins it keeps, in the order they were installed', () => {
    const database = openDatabase(':memory:');

    savePlugin(database, archive);
    savePlugin(database, folder);

    expect(listPlugins(database)).toEqual([archive, folder]);
  });

  it('keeps a plugin in place of the record of its id, where that record was in the order', () => {
    const database = openDatabase(':memory:');
    const updated: PluginRecord = { ...archive, version: '1.3.0', source: 'folder', path: '/Users/someone/archive' };

    savePlugin(database, archive);
    savePlugin(database, folder);
    savePlugin(database, updated);

    expect(listPlugins(database)).toEqual([updated, folder]);
  });

  it('switches a plugin off and on', () => {
    const database = openDatabase(':memory:');

    savePlugin(database, archive);
    setPluginEnabled(database, archive.id, false);

    expect(listPlugins(database)).toEqual([{ ...archive, enabled: false }]);

    setPluginEnabled(database, archive.id, true);

    expect(listPlugins(database)).toEqual([archive]);
  });

  it('forgets a deleted plugin', () => {
    const database = openDatabase(':memory:');

    savePlugin(database, archive);
    savePlugin(database, folder);
    deletePlugin(database, archive.id);

    expect(listPlugins(database)).toEqual([folder]);
  });

  it('refuses a source other than an archive or a folder', () => {
    const database = openDatabase(':memory:');

    expect(() => savePlugin(database, { ...archive, source: 'link' as PluginRecord['source'] })).toThrow(
      /CHECK constraint failed/
    );
  });
});
