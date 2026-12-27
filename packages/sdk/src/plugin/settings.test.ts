import { describe, expect, expectTypeOf, it } from 'vitest';

import { definePlugin } from './plugin.js';
import { defineSettings } from './settings.js';
import type { SettingsValuesOf } from './settings.js';

const settings = defineSettings({
  quality: {
    type: 'choice',
    label: { en: 'Preferred quality', ru: 'Качество' },
    options: [
      { value: 'best', label: 'Best available' },
      { value: 'audio', label: { en: 'Audio only', ru: 'Только звук' } },
    ],
    default: 'best',
  },
  limit: { type: 'number', label: 'Files at most', min: 1, max: 30, integer: true, default: 5 },
  folder: { type: 'text', label: 'Folder', description: 'Inside the download folder', default: 'Saved' },
  metadata: { type: 'toggle', label: 'Write metadata', default: true },
});

type Values = { quality: 'best' | 'audio'; limit: number; folder: string; metadata: boolean };

describe('defineSettings', () => {
  it('gives back the description it is given, in the order of its settings', () => {
    const definition = { metadata: { type: 'toggle', label: 'Write metadata', default: true } } as const;

    expect(defineSettings(definition)).toBe(definition);
    expect(Object.keys(settings)).toEqual(['quality', 'limit', 'folder', 'metadata']);
  });

  it("gives the type of the settings' values, a choice's as the values of its options", () => {
    expectTypeOf<SettingsValuesOf<typeof settings>>().toEqualTypeOf<Values>();
  });

  it('types ctx.settings.get() of a plugin defined with that type', () => {
    definePlugin<SettingsValuesOf<typeof settings>>({
      async handle(_, ctx) {
        expectTypeOf(await ctx.settings.get()).toEqualTypeOf<Readonly<Values>>();
      },
    });
  });

  it('refuses a setting the host cannot draw, or one whose default is of another kind', () => {
    // @ts-expect-error The host draws no date.
    defineSettings({ when: { type: 'date', label: 'When', default: '' } });

    // @ts-expect-error A toggle's default is a boolean.
    defineSettings({ subtitles: { type: 'toggle', label: 'Subtitles', default: 'yes' } });

    // @ts-expect-error An option of a choice has a value.
    defineSettings({ quality: { type: 'choice', label: 'Quality', options: [{ label: 'Best' }], default: 'best' } });

    // @ts-expect-error A text is a string, or strings by language.
    defineSettings({ folder: { type: 'text', label: { en: 1 }, default: '' } });
  });
});
