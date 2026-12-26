import { describe, expect, it } from 'vitest';

import { fileWriteSchema, MAX_FILE_BYTES } from './files.js';

describe('fileWriteSchema', () => {
  it('accepts a text file at a path in the download folder', () => {
    const file = { path: 'Films/A film.json', content: '{"title":"A film"}' };

    expect(fileWriteSchema.parse(file)).toEqual(file);
  });

  it('accepts content of exactly 16 MiB, and refuses one byte more', () => {
    const content = 'x'.repeat(MAX_FILE_BYTES);

    expect(fileWriteSchema.safeParse({ path: 'a.txt', content }).success).toBe(true);
    expect(fileWriteSchema.safeParse({ path: 'a.txt', content: `${content}x` }).error?.issues).toMatchObject([
      { path: ['content'], message: 'A file holds at most 16 MiB of text' },
    ]);
  });

  it('counts the content in bytes of UTF-8, not in characters', () => {
    const content = 'я'.repeat(MAX_FILE_BYTES / 2 + 1);

    expect(fileWriteSchema.safeParse({ path: 'a.txt', content }).error?.issues).toMatchObject([{ path: ['content'] }]);
  });

  it.each(['../outside.json', '/etc/passwd', '.hidden'])('refuses the path %j', (path) => {
    expect(fileWriteSchema.safeParse({ path, content: '' }).error?.issues).toMatchObject([{ path: ['path'] }]);
  });
});
