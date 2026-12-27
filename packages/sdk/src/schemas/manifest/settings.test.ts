import { describe, expect, it } from 'vitest';

import { settingSchema, settingsSchema, settingsValuesSchema, settingValueSchema } from './settings.js';
import type { Setting } from './settings.js';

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
    { key: 'limit', type: 'number', label: '%settings.limit%', default: 10, min: 1, max: 100, integer: true },
    { key: 'limit', type: 'number', label: '%settings.limit%', default: 1.5, integer: false },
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

  it('takes a number for any finite number unless it asks for a whole one', () => {
    expect(settingSchema.parse({ key: 'limit', type: 'number', label: '%limit%', default: 1.5 })).toMatchObject({
      integer: false,
    });
  });

  it('takes a text whose default holds at most 1000 characters', () => {
    const text = { key: 'folder', type: 'text', label: '%settings.folder%' };

    expect(settingSchema.safeParse({ ...text, default: 'a'.repeat(1000) }).success).toBe(true);
    expect(settingSchema.safeParse({ ...text, default: 'a'.repeat(1001) }).success).toBe(false);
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

  it.each([
    [{ default: 1.5 }, 'default', 'The default is not a safe integer'],
    [{ default: 1, min: 0.5 }, 'min', 'The minimum is not a safe integer'],
    [{ default: 1, max: 2 ** 53 }, 'max', 'The maximum is not a safe integer'],
  ])('refuses a whole number with %j', (limits, path, message) => {
    const result = settingSchema.safeParse({
      key: 'limit',
      type: 'number',
      label: '%limit%',
      integer: true,
      ...limits,
    });

    expect(result.error?.issues).toMatchObject([{ message, path: [path] }]);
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

  it.each(['1080p', 'HD_60', 'audio-only', 'a'.repeat(64)])('takes %j as the value of an option', (value) => {
    const options = [{ value, label: '%settings.quality.option%' }];

    expect(settingSchema.safeParse({ ...quality, options, default: value }).success).toBe(true);
  });

  it.each(['', 'best quality', 'a.b', 'é', 'a'.repeat(65)])('refuses %j as the value of an option', (value) => {
    const options = [{ value, label: '%settings.quality.option%' }];

    expect(settingSchema.safeParse({ ...quality, options, default: value }).success).toBe(false);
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

describe('settingValueSchema', () => {
  const field = { key: 'field', label: '%field%' };

  function takes(setting: Setting, value: unknown): boolean {
    return settingValueSchema(setting).safeParse(value).success;
  }

  it('takes a text of at most 1000 characters', () => {
    const text: Setting = { ...field, type: 'text', default: '' };

    expect(takes(text, '')).toBe(true);
    expect(takes(text, 'a'.repeat(1000))).toBe(true);
    expect(takes(text, 'a'.repeat(1001))).toBe(false);
    expect(takes(text, 1)).toBe(false);
  });

  it('takes a finite number within the limits of the setting', () => {
    const number: Setting = { ...field, type: 'number', default: 5, min: 1, max: 10, integer: false };

    expect(takes(number, 1)).toBe(true);
    expect(takes(number, 10)).toBe(true);
    expect(takes(number, 2.5)).toBe(true);
    expect(takes(number, 0.5)).toBe(false);
    expect(takes(number, 11)).toBe(false);
    expect(takes(number, '5')).toBe(false);
  });

  it('takes any finite number from a setting without limits', () => {
    const number: Setting = { ...field, type: 'number', default: 0, integer: false };

    expect(takes(number, -1e300)).toBe(true);
    expect(takes(number, Infinity)).toBe(false);
    expect(takes(number, NaN)).toBe(false);
  });

  it('takes only a safe integer from a setting that asks for a whole number', () => {
    const number: Setting = { ...field, type: 'number', default: 5, integer: true };

    expect(takes(number, 5)).toBe(true);
    expect(takes(number, 2.5)).toBe(false);
    expect(takes(number, 2 ** 53)).toBe(false);
  });

  it('takes a boolean for a toggle', () => {
    const toggle: Setting = { ...field, type: 'toggle', default: false };

    expect(takes(toggle, true)).toBe(true);
    expect(takes(toggle, 'true')).toBe(false);
    expect(takes(toggle, 1)).toBe(false);
  });

  it('takes only the value of an option for a choice', () => {
    const choice = settingSchema.parse(quality);

    expect(takes(choice, 'best')).toBe(true);
    expect(takes(choice, 'audio')).toBe(true);
    expect(takes(choice, 'worst')).toBe(false);
    expect(takes(choice, '')).toBe(false);
  });
});
