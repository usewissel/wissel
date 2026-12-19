import { describe, expect, it } from 'vitest';

import { localeFileSchema, localeTagSchema, textKeySchema, textRefSchema } from './locale.js';

describe('localeTagSchema', () => {
  it.each(['en', 'ru', 'fil', 'pt-BR', 'zh-Hant', 'zh-Hant-TW', 'es-419'])('accepts %j', (tag) => {
    expect(localeTagSchema.safeParse(tag).success).toBe(true);
  });

  it.each(['', 'EN', 'pt-br', 'pt_BR', 'zh-hant', 'english', 'en-', 'en-US-x-private'])('refuses %j', (tag) => {
    expect(localeTagSchema.safeParse(tag).success).toBe(false);
  });
});

describe('textKeySchema and textRefSchema', () => {
  it.each(['name', 'settings.quality', 'settings.quality.best', 'settings.preferred-quality', 'option_2'])(
    'accept the key %j, and as a reference between percent signs',
    (key) => {
      expect(textKeySchema.safeParse(key).success).toBe(true);
      expect(textRefSchema.safeParse(`%${key}%`).success).toBe(true);
    }
  );

  it.each(['', 'a b', '.name', 'name.', 'settings..quality', 'имя', '%name%'])('refuse the key %j', (key) => {
    expect(textKeySchema.safeParse(key).success).toBe(false);
  });

  it.each(['name', 'Internet Archive', '%name', 'name%', '%%', '%a b%', '%%name%%'])(
    'refuse %j as a reference',
    (ref) => {
      expect(textRefSchema.safeParse(ref).success).toBe(false);
    }
  );
});

describe('localeFileSchema', () => {
  it('accepts texts by key', () => {
    const texts = { 'name': 'Internet Archive', 'settings.quality': 'Preferred quality' };

    expect(localeFileSchema.parse(texts)).toEqual(texts);
  });

  it('refuses a key that is not a text key', () => {
    expect(localeFileSchema.safeParse({ 'a b': 'Text' }).success).toBe(false);
  });

  it('refuses an empty text', () => {
    expect(localeFileSchema.safeParse({ name: '' }).success).toBe(false);
  });

  it('refuses nested texts', () => {
    expect(localeFileSchema.safeParse({ settings: { quality: 'Preferred quality' } }).success).toBe(false);
  });
});
