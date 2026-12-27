import type { DatabaseSync } from 'node:sqlite';
import type { Setting } from '@wissel/sdk';
import { describe, expect, it } from 'vitest';

import type { Plugins } from '../plugins';
import { openDatabase } from '../storage';

import { createSettings } from './settings';

const ARCHIVE = 'example.archive';

const GALLERY = 'example.gallery';

const quality: Setting = {
  key: 'quality',
  type: 'choice',
  label: '%settings.quality%',
  description: '%settings.quality.hint%',
  options: [
    { value: 'best', label: '%settings.quality.best%' },
    { value: 'audio', label: '%settings.quality.audio%' },
  ],
  default: 'best',
};

const limit: Setting = {
  key: 'limit',
  type: 'number',
  label: '%settings.limit%',
  min: 1,
  max: 30,
  default: 5,
  integer: true,
};

const folder: Setting = { key: 'folder', type: 'text', label: '%settings.folder%', default: 'Saved' };

const metadata: Setting = { key: 'metadata', type: 'toggle', label: '%settings.metadata%', default: true };

const declared = [quality, limit, folder, metadata];

/** The host's database, with the plugins `ids` installed. */
function databaseWith(...ids: string[]): DatabaseSync {
  const database = openDatabase(':memory:');

  for (const id of ids) {
    database
      .prepare(
        `INSERT INTO plugins (id, version, source, path, enabled, granted_permissions)
         VALUES (:id, '1.0.0', 'folder', '/plugins', 1, '{}')`
      )
      .run({ id });
  }

  return database;
}

/**
 * The settings of the plugins whose files pass the check, by id, as the test changes them, each text told as the
 * reference it is given.
 */
function pluginsDeclaring(settings: Map<string, readonly Setting[]>): Pick<Plugins, 'settings'> {
  return {
    settings(id) {
      const declaredBy = settings.get(id);

      return declaredBy && { settings: declaredBy, text: (ref) => `text of ${ref}` };
    },
  };
}

function setUp() {
  const database = databaseWith(ARCHIVE, GALLERY);
  const declaring = new Map<string, readonly Setting[]>([[ARCHIVE, declared]]);

  return { database, declaring, settings: createSettings({ database, plugins: pluginsDeclaring(declaring) }) };
}

describe('createSettings', () => {
  it('gives the default of every setting the plugin declares while the user has saved none', () => {
    const { settings } = setUp();

    expect(settings.values(ARCHIVE)).toEqual({ quality: 'best', limit: 5, folder: 'Saved', metadata: true });
  });

  it('gives no values to a plugin that declares no settings, or whose files do not pass the check', () => {
    const { declaring, settings } = setUp();

    declaring.set(GALLERY, []);

    expect(settings.values(GALLERY)).toEqual({});
    expect(settings.values('example.missing')).toEqual({});
  });

  it('saves a value its setting takes, and gives it over the default', () => {
    const { settings } = setUp();

    expect(settings.set(ARCHIVE, 'quality', 'audio')).toBe('saved');
    expect(settings.set(ARCHIVE, 'limit', 30)).toBe('saved');
    expect(settings.set(ARCHIVE, 'folder', '')).toBe('saved');
    expect(settings.set(ARCHIVE, 'metadata', false)).toBe('saved');
    expect(settings.set(ARCHIVE, 'limit', 12)).toBe('saved');

    expect(settings.values(ARCHIVE)).toEqual({ quality: 'audio', limit: 12, folder: '', metadata: false });
  });

  it.each([
    ['quality', 'worst'],
    ['quality', 1],
    ['limit', 2.5],
    ['limit', 31],
    ['limit', '5'],
    ['folder', 'x'.repeat(1001)],
    ['metadata', 'false'],
  ])('refuses to save %s as %j, which its setting does not take', (key, value) => {
    const { settings } = setUp();

    expect(settings.set(ARCHIVE, key, value)).toBe('invalid');
    expect(settings.values(ARCHIVE)).toEqual({ quality: 'best', limit: 5, folder: 'Saved', metadata: true });
  });

  it('saves nothing for a setting the plugin does not declare, or a plugin whose files do not pass the check', () => {
    const { database, settings } = setUp();

    expect(settings.set(ARCHIVE, 'speed', 2)).toBe('unavailable');
    expect(settings.set(GALLERY, 'quality', 'best')).toBe('unavailable');
    expect(database.prepare('SELECT * FROM plugin_settings').all()).toEqual([]);
  });

  it('gives the default for a value an update leaves its setting not taking, and the value again once one does', () => {
    const { declaring, settings } = setUp();
    const updated: Setting[] = [
      { ...quality, options: [{ value: 'best', label: '%settings.quality.best%' }] },
      { ...limit, max: 10 },
      { key: 'metadata', type: 'choice', label: '%m%', options: [{ value: 'on', label: '%on%' }], default: 'on' },
    ];

    settings.set(ARCHIVE, 'quality', 'audio');
    settings.set(ARCHIVE, 'limit', 20);
    settings.set(ARCHIVE, 'folder', 'Films');
    settings.set(ARCHIVE, 'metadata', false);
    declaring.set(ARCHIVE, updated);

    expect(settings.values(ARCHIVE)).toEqual({ quality: 'best', limit: 5, metadata: 'on' });

    declaring.set(ARCHIVE, declared);

    expect(settings.values(ARCHIVE)).toEqual({ quality: 'audio', limit: 20, folder: 'Films', metadata: false });
  });

  it('draws the form of the settings in the order the plugin declares them, with their texts and current values', () => {
    const { settings } = setUp();

    settings.set(ARCHIVE, 'quality', 'audio');

    expect(settings.form(ARCHIVE)).toEqual([
      {
        key: 'quality',
        label: 'text of %settings.quality%',
        description: 'text of %settings.quality.hint%',
        type: 'choice',
        value: 'audio',
        options: [
          { value: 'best', label: 'text of %settings.quality.best%' },
          { value: 'audio', label: 'text of %settings.quality.audio%' },
        ],
      },
      { key: 'limit', label: 'text of %settings.limit%', type: 'number', value: 5, min: 1, max: 30, integer: true },
      { key: 'folder', label: 'text of %settings.folder%', type: 'text', value: 'Saved', maxLength: 1000 },
      { key: 'metadata', label: 'text of %settings.metadata%', type: 'toggle', value: true },
    ]);
  });

  it('gives a number field without limits none', () => {
    const { declaring, settings } = setUp();

    declaring.set(ARCHIVE, [{ key: 'speed', type: 'number', label: '%speed%', default: 1.5, integer: false }]);

    expect(settings.form(ARCHIVE)).toEqual([
      { key: 'speed', label: 'text of %speed%', type: 'number', value: 1.5, integer: false },
    ]);
  });

  it('draws no form for a plugin that declares no settings, or whose files do not pass the check', () => {
    const { declaring, settings } = setUp();

    declaring.set(GALLERY, []);

    expect(settings.form(GALLERY)).toBeUndefined();
    expect(settings.form('example.missing')).toBeUndefined();
  });

  it("resets a plugin's values to the defaults, those its settings no longer take included, and no other's", () => {
    const { database, declaring, settings } = setUp();

    declaring.set(GALLERY, [metadata]);
    settings.set(ARCHIVE, 'quality', 'audio');
    settings.set(ARCHIVE, 'folder', 'Films');
    settings.set(GALLERY, 'metadata', false);
    declaring.set(ARCHIVE, [quality]);
    settings.reset(ARCHIVE);
    declaring.set(ARCHIVE, declared);

    expect(settings.values(ARCHIVE)).toEqual({ quality: 'best', limit: 5, folder: 'Saved', metadata: true });
    expect(settings.values(GALLERY)).toEqual({ metadata: false });
    expect(
      database
        .prepare('SELECT plugin_id FROM plugin_settings')
        .all()
        .map((row) => row.plugin_id)
    ).toEqual([GALLERY]);
  });

  it('keeps no values of a plugin once it is removed', () => {
    const { database, settings } = setUp();

    settings.set(ARCHIVE, 'quality', 'audio');
    database.prepare('DELETE FROM plugins WHERE id = :id').run({ id: ARCHIVE });

    expect(database.prepare('SELECT * FROM plugin_settings').all()).toEqual([]);
  });
});
