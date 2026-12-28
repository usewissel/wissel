import { describe, expect, it } from 'vitest';

import { createText } from './texts.js';

const text = createText({
  'picker.title': 'Choose what to save from {title}',
  'files.count': 'Files: {count}',
  'files.downloaded': '{downloaded} of {count} downloaded before',
  'errors.page': 'The link leads to a page, not a file',
  literal: 'Braces stay: {}, { title }, {1}, {title',
});

describe('createText', () => {
  it('gives the text of a key', () => {
    expect(text('errors.page')).toBe('The link leads to a page, not a file');
  });

  it('fills in every placeholder with its value, a number as String writes it', () => {
    expect(text('picker.title', { title: 'About Bananas' })).toBe('Choose what to save from About Bananas');
    expect(text('files.count', { count: 1234.5 })).toBe('Files: 1234.5');
    expect(text('files.downloaded', { downloaded: 7, count: 12 })).toBe('7 of 12 downloaded before');
  });

  it('leaves values no placeholder names unused', () => {
    expect(text('files.count', { count: 3, title: 'unused' })).toBe('Files: 3');
  });

  it('keeps braces around anything but a name as they are', () => {
    expect(text('literal')).toBe('Braces stay: {}, { title }, {1}, {title');
  });

  it('fills in a value that itself holds a placeholder once, as it is', () => {
    expect(text('picker.title', { title: '{count}' })).toBe('Choose what to save from {count}');
  });

  it('throws a RangeError for a key with no text, one of an object prototype included', () => {
    expect(() => text('errors.missing')).toThrow(RangeError);
    expect(() => text('errors.missing')).toThrow("The plugin's locale files have no text errors.missing");
    expect(() => text('toString')).toThrow(RangeError);
  });

  it('throws a TypeError for a placeholder with no value, one of an object prototype included', () => {
    expect(() => text('files.count')).toThrow(TypeError);
    expect(() => text('files.count')).toThrow('The text files.count needs a value for {count}');
    expect(() => createText({ greeting: '{toString}' })('greeting', {})).toThrow(TypeError);
  });
});
