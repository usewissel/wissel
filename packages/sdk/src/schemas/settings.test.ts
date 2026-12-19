import { describe, expect, it } from 'vitest';

import { settingSchema, settingsSchema, settingsValuesSchema } from './settings.js';

const quality = {
  key: 'quality',
  type: 'choice',
  label: '%settings.quality%',
  options: [
    { value: 'best', label: '%settings.quality.best%' },
    { value: 'audio', label: '%settings.quality.audio%' },
  ],
  default: 'best',
};

describe('settingSchema', () => {
  it.each([
    { key: 'folder', type: 'text', label: '%settings.folder%', default: '' },
    { key: 'limit', type: 'number', label: '%settings.limit%', default: 10, min: 1, max: 100 },
    { key: 'limit', type: 'number', label: '%settings.limit%', default: 1.5 },
    {
      key: 'subtitles',
      type: 'toggle',
      label: '%settings.subtitles%',
      description: '%settings.subs.hint%',
      default: true,
    },
    quality,
  ])('accepts a $type field', (setting) => {
    expect(settingSchema.parse(setting)).toEqual(setting);
  });

  it('refuses a kind of field the host cannot draw', () => {
    expect(settingSchema.safeParse({ key: 'when', type: 'date', label: '%when%', default: '' }).success).toBe(false);
  });

  it.each(['Quality', 'preferred-quality', 'preferred_quality', '1st', ''])('refuses the key %j', (key) => {
    expect(settingSchema.safeParse({ ...quality, key }).success).toBe(false);
  });

  it('refuses a label that is text rather than a reference to a text', () => {
    expect(settingSchema.safeParse({ ...quality, label: 'Preferred quality' }).success).toBe(false);
  });

  it('refuses a key it does not know', () => {
    expect(settingSchema.safeParse({ ...quality, placeholder: '%x%' }).success).toBe(false);
  });

  it('refuses a default of another kind', () => {
    expect(settingSchema.safeParse({ key: 'on', type: 'toggle', label: '%on%', default: 'yes' }).success).toBe(false);
  });

  it.each([
    [{ default: 0, min: 1 }, 'The default is less than the minimum'],
    [{ default: 101, max: 100 }, 'The default is greater than the maximum'],
    [{ default: 5, min: 10, max: 1 }, 'The minimum is greater than the maximum'],
  ])('refuses a number with %j', (limits, message) => {
    const result = settingSchema.safeParse({ key: 'limit', type: 'number', label: '%limit%', ...limits });

    expect(result.error?.issues).toContainEqual(expect.objectContaining({ message }));
  });

  it('refuses a number that is not finite', () => {
    expect(settingSchema.safeParse({ key: 'limit', type: 'number', label: '%limit%', default: Infinity }).success).toBe(
      false
    );
  });

  it('refuses a choice whose default is not one of its options', () => {
    const result = settingSchema.safeParse({ ...quality, default: 'worst' });

    expect(result.error?.issues).toMatchObject([
      { message: 'The default is not one of the options', path: ['default'] },
    ]);
  });

  it('refuses a choice with a repeated value', () => {
    const options = [...quality.options, { value: 'best', label: '%settings.quality.again%' }];
    const result = settingSchema.safeParse({ ...quality, options });

    expect(result.error?.issues).toMatchObject([
      { message: 'Repeats an earlier entry', path: ['options', 2, 'value'] },
    ]);
  });

  it('refuses a choice without options', () => {
    expect(settingSchema.safeParse({ ...quality, options: [] }).success).toBe(false);
  });
});

describe('settingsSchema', () => {
  it('keeps the order of the fields', () => {
    const toggle = { key: 'subtitles', type: 'toggle', label: '%settings.subtitles%', default: false };

    expect(settingsSchema.parse([toggle, quality])).toEqual([toggle, quality]);
  });

  it('refuses a repeated key', () => {
    const result = settingsSchema.safeParse([quality, { ...quality, label: '%settings.again%' }]);

    expect(result.error?.issues).toMatchObject([{ message: 'Repeats an earlier entry', path: [1, 'key'] }]);
  });
});

describe('settingsValuesSchema', () => {
  it('accepts values by key', () => {
    const values = { quality: 'best', limit: 10, subtitles: true };

    expect(settingsValuesSchema.parse(values)).toEqual(values);
  });

  it.each([{ quality: null }, { quality: ['best'] }, { Quality: 'best' }])('refuses %j', (values) => {
    expect(settingsValuesSchema.safeParse(values).success).toBe(false);
  });
});
