import { describe, expect, it } from 'vitest';

import { manifestSchema } from '../schemas/manifest/manifest.js';

import { textKeys, translationProblems } from './texts.js';

const minimal = {
  id: 'example.archive',
  version: '1.2.0',
  apiVersion: '^0.1.0',
  main: 'plugin.js',
  icon: 'icon.png',
  locales: 'locales',
  defaultLocale: 'en',
  name: '%name%',
  description: '%description%',
  matches: ['https://archive.org/details/*'],
  permissions: { sites: ['archive.org'] },
};

function keysOf(manifest: object): string[] {
  return textKeys(manifestSchema.parse(manifest));
}

describe('textKeys', () => {
  it('lists the name and the description of a manifest without settings', () => {
    expect(keysOf(minimal)).toEqual(['name', 'description']);
  });

  it('lists the label and description of each setting and the labels of the options of a choice', () => {
    const settings = [
      { key: 'folder', type: 'text', label: '%settings.folder%', default: '' },
      { key: 'limit', type: 'number', label: '%settings.limit%', description: '%settings.limit.hint%', default: 10 },
      {
        key: 'quality',
        type: 'choice',
        label: '%settings.quality%',
        options: [
          { value: 'best', label: '%settings.quality.best%' },
          { value: 'audio', label: '%settings.quality.audio%' },
        ],
        default: 'best',
      },
    ];

    expect(keysOf({ ...minimal, settings })).toEqual([
      'name',
      'description',
      'settings.folder',
      'settings.limit',
      'settings.limit.hint',
      'settings.quality',
      'settings.quality.best',
      'settings.quality.audio',
    ]);
  });

  it('lists a key that the manifest names more than once only once, where it first comes', () => {
    const settings = [
      { key: 'subtitles', type: 'toggle', label: '%settings.subtitles%', description: '%name%', default: true },
      { key: 'captions', type: 'toggle', label: '%settings.subtitles%', default: false },
    ];

    expect(keysOf({ ...minimal, settings })).toEqual(['name', 'description', 'settings.subtitles']);
  });
});

describe('translationProblems', () => {
  const defaults = {
    'picker.title': 'Choose what to save from {title}',
    'files.count': 'Files: {count}',
    'errors.page': 'The link leads to a page, not a file',
  };

  it('passes a translation of some of the texts, with their placeholders or fewer, in any order', () => {
    expect(
      translationProblems(defaults, {
        'files.count': 'Файлов: {count}',
        'picker.title': 'Что сохранить',
        'errors.page': 'По ссылке страница, а не файл {}',
      })
    ).toEqual([]);
  });

  it('tells a text under a key the default language has no text under, one of an object prototype included', () => {
    expect(translationProblems(defaults, { 'picker.titel': 'Что сохранить', toString: 'Строка' })).toEqual([
      { key: 'picker.titel', message: 'The default language has no text under this key' },
      { key: 'toString', message: 'The default language has no text under this key' },
    ]);
  });

  it("tells, once each, the placeholders the default language's text under the same key does not have", () => {
    expect(translationProblems(defaults, { 'files.count': '{cnt} из {count}, снова {cnt}, {n}' })).toEqual([
      { key: 'files.count', message: "Has the placeholder {cnt}, which the default language's text does not have" },
      { key: 'files.count', message: "Has the placeholder {n}, which the default language's text does not have" },
    ]);
  });
});
