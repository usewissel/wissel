import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import { openDatabase } from '../storage';

import { deleteRememberedChoice, listRememberedChoices, rememberedOption, saveRememberedChoice } from './remembered';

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

const quality = { plugin: 'example.archive', rememberAs: 'quality', optionId: '1080p', label: '1080p, MP4' };

const language = { plugin: 'example.archive', rememberAs: 'audio-language', optionId: 'en', label: 'English' };

const format = { plugin: 'example.gallery', rememberAs: 'format', optionId: 'png', label: 'PNG' };

describe('remembered choices', () => {
  it('keeps the choices of every plugin, in the order they were first remembered', () => {
    const database = databaseWith('example.archive', 'example.gallery');

    expect(listRememberedChoices(database)).toEqual([]);

    saveRememberedChoice(database, quality);
    saveRememberedChoice(database, format);
    saveRememberedChoice(database, language);

    expect(listRememberedChoices(database)).toEqual([quality, format, language]);
    expect(rememberedOption(database, 'example.archive', 'quality')).toBe('1080p');
    expect(rememberedOption(database, 'example.archive', 'format')).toBeUndefined();
    expect(rememberedOption(database, 'example.gallery', 'quality')).toBeUndefined();
  });

  it('replaces the choice remembered under the same question, which keeps its place', () => {
    const database = databaseWith('example.archive', 'example.gallery');
    const audio = { ...quality, optionId: 'audio', label: 'Audio only' };

    saveRememberedChoice(database, quality);
    saveRememberedChoice(database, format);
    saveRememberedChoice(database, audio);

    expect(listRememberedChoices(database)).toEqual([audio, format]);
  });

  it('forgets the choice remembered under a question, and only that one', () => {
    const database = databaseWith('example.archive');

    saveRememberedChoice(database, quality);
    saveRememberedChoice(database, language);
    deleteRememberedChoice(database, 'example.archive', 'quality');
    deleteRememberedChoice(database, 'example.archive', 'format');

    expect(listRememberedChoices(database)).toEqual([language]);
  });

  it("deletes a plugin's choices together with it, and keeps no choice for a plugin not installed", () => {
    const database = databaseWith('example.archive', 'example.gallery');

    saveRememberedChoice(database, quality);
    saveRememberedChoice(database, format);
    database.prepare('DELETE FROM plugins WHERE id = :id').run({ id: 'example.archive' });

    expect(listRememberedChoices(database)).toEqual([format]);
    expect(() => saveRememberedChoice(database, quality)).toThrow(/FOREIGN KEY/);
  });
});
