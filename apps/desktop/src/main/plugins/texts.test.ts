import type { LocaleFile } from '@wissel/sdk';
import { manifestSchema } from '@wissel/sdk/schemas';
import { describe, expect, it } from 'vitest';

import type { CheckedPlugin } from './check';
import { pickLocale, textFor } from './texts';

describe('pickLocale', () => {
  const available = ['en', 'de', 'pt-BR', 'zh-Hant'];

  it.each([
    [['de'], 'de'],
    [['pt-BR'], 'pt-BR'],
    [['PT-br'], 'pt-BR'],
    [['de-AT'], 'de'],
    [['zh-Hant-TW'], 'zh-Hant'],
    [['fr-FR', 'de-AT', 'en-US'], 'de'],
  ])('picks, for the languages %j, %j', (preferred, locale) => {
    expect(pickLocale(available, preferred, 'en')).toBe(locale);
  });

  it.each([[['pt-PT']], [['zh-Hans-CN']], [['fr']], [[]]])(
    'picks the default language for the languages %j, none of which the plugin has',
    (preferred) => {
      expect(pickLocale(available, preferred, 'en')).toBe('en');
    }
  );
});

describe('textFor', () => {
  const plugin: CheckedPlugin = {
    manifest: manifestSchema.parse({
      id: 'example.archive',
      version: '1.2.0',
      apiVersion: '^0.1.0',
      main: 'plugin.js',
      icon: 'icon.png',
      locales: 'locales',
      defaultLocale: 'en',
      name: '%name%',
      description: '%description%',
      matches: ['*'],
      permissions: { sites: ['*'] },
    }),
    locales: new Map<string, LocaleFile>([
      ['en', { name: 'Internet Archive', description: 'Saves what archive.org holds' }],
      ['de', { name: 'Internet-Archiv' }],
    ]),
  };

  it('gives the text in the language asked for', () => {
    expect(textFor(plugin, 'de', '%name%')).toBe('Internet-Archiv');
  });

  it('gives the text in the default language where the language asked for lacks it', () => {
    expect(textFor(plugin, 'de', '%description%')).toBe('Saves what archive.org holds');
  });

  it('gives the reference itself for a key no locale file holds, an inherited one included', () => {
    expect(textFor(plugin, 'de', '%settings.quality%')).toBe('%settings.quality%');
    expect(textFor(plugin, 'de', '%constructor%')).toBe('%constructor%');
  });
});
