import { describe, expect, it } from 'vitest';

import { chooseManyRequestSchema, chooseManyResultSchema, chooseRequestSchema, chooseResultSchema } from './ui.js';

const request = {
  title: 'A film',
  options: [
    {
      id: '1080p',
      label: '1080p',
      details: 'MP4, H.264',
      size: 1_500_000_000,
      thumbnail: 'https://archive.org/services/img/x',
    },
    { id: 'audio', label: 'Audio only' },
  ],
};

describe('chooseRequestSchema', () => {
  it('accepts options with what the user needs to choose', () => {
    expect(chooseRequestSchema.parse(request)).toEqual(request);
  });

  it('accepts a request without a title', () => {
    expect(chooseRequestSchema.safeParse({ options: request.options }).success).toBe(true);
  });

  it('refuses no options at all', () => {
    expect(chooseRequestSchema.safeParse({ options: [] }).success).toBe(false);
  });

  it('refuses a repeated id', () => {
    const options = [...request.options, { id: 'audio', label: 'Audio again' }];

    expect(chooseRequestSchema.safeParse({ options }).error?.issues).toMatchObject([
      { path: ['options', 2, 'id'], message: 'Repeats an earlier entry' },
    ]);
  });

  it.each([
    [{ id: '', label: 'x' }],
    [{ id: 'x', label: '' }],
    [{ id: 'x', label: 'x', size: -1 }],
    [{ id: 'x', label: 'x', size: 1.5 }],
    [{ id: 'x', label: 'x', thumbnail: 'data:image/png;base64,AAAA' }],
    [{ id: 'x', label: 'x', thumbnail: 'file:///etc/passwd' }],
  ])('refuses the option %j', (option) => {
    expect(chooseRequestSchema.safeParse({ options: [option] }).success).toBe(false);
  });

  it("refuses the plugin's own fields, which stay in its sandbox", () => {
    const option = { id: 'x', label: 'x', streams: [{ url: 'https://a.org/x.mp4' }] };

    expect(chooseRequestSchema.safeParse({ options: [option] }).success).toBe(false);
  });

  it('refuses a choice of several options', () => {
    expect(chooseRequestSchema.safeParse({ ...request, multiple: true }).success).toBe(false);
  });

  it('refuses an option checked at first, which only the picker of several takes', () => {
    expect(chooseRequestSchema.safeParse({ options: [{ id: 'x', label: 'x', checked: true }] }).success).toBe(false);
  });

  it.each(['quality', 'audio-language', 'size-2', 'x'.repeat(64)])('accepts the question %j to remember', (name) => {
    expect(chooseRequestSchema.safeParse({ ...request, rememberAs: name }).success).toBe(true);
  });

  it.each(['', 'Quality', 'audio_language', 'item 1', 'качество', 'x'.repeat(65)])(
    'refuses the question %j to remember',
    (name) => {
      expect(chooseRequestSchema.safeParse({ ...request, rememberAs: name }).success).toBe(false);
    }
  );

  it('takes at most 100 options', () => {
    const options = Array.from({ length: 101 }, (_, index) => ({ id: String(index), label: String(index) }));

    expect(chooseRequestSchema.safeParse({ options: options.slice(0, 100) }).success).toBe(true);
    expect(chooseRequestSchema.safeParse({ options }).success).toBe(false);
  });

  it.each([
    ['title', 300, (text: string) => ({ title: text, options: [{ id: 'x', label: 'x' }] })],
    ['id', 200, (text: string) => ({ options: [{ id: text, label: 'x' }] })],
    ['label', 200, (text: string) => ({ options: [{ id: 'x', label: text }] })],
    ['details', 500, (text: string) => ({ options: [{ id: 'x', label: 'x', details: text }] })],
  ])('takes a %s of at most %i characters', (_field, length, requestWith) => {
    expect(chooseRequestSchema.safeParse(requestWith('x'.repeat(length))).success).toBe(true);
    expect(chooseRequestSchema.safeParse(requestWith('x'.repeat(length + 1))).success).toBe(false);
  });

  it('takes a thumbnail address of at most 8192 characters', () => {
    const address = (length: number) => `https://archive.org/${'x'.repeat(length - 'https://archive.org/'.length)}`;

    expect(
      chooseRequestSchema.safeParse({ options: [{ id: 'x', label: 'x', thumbnail: address(8192) }] }).success
    ).toBe(true);
    expect(
      chooseRequestSchema.safeParse({ options: [{ id: 'x', label: 'x', thumbnail: address(8193) }] }).success
    ).toBe(false);
  });
});

describe('chooseResultSchema', () => {
  it('accepts the id of the chosen option, or null', () => {
    expect(chooseResultSchema.parse({ id: 'audio' })).toEqual({ id: 'audio' });
    expect(chooseResultSchema.parse(null)).toBeNull();
  });

  it('refuses several ids', () => {
    expect(chooseResultSchema.safeParse({ ids: ['audio', '1080p'] }).success).toBe(false);
  });
});

const playlists = {
  title: 'Playlists',
  options: [
    { id: 'road', label: 'Road', details: 'Tracks: 31', size: 250_000_000, checked: true },
    { id: 'calm', label: 'Calm', checked: false },
    { id: 'old', label: 'Old', thumbnail: 'https://example.com/old.jpg' },
  ],
};

describe('chooseManyRequestSchema', () => {
  it('accepts options with what the user needs to choose, each checked at first or not', () => {
    expect(chooseManyRequestSchema.parse(playlists)).toEqual(playlists);
  });

  it('accepts a request without a title', () => {
    expect(chooseManyRequestSchema.safeParse({ options: playlists.options }).success).toBe(true);
  });

  it('refuses a question to remember, since the host never remembers the answer', () => {
    expect(chooseManyRequestSchema.safeParse({ ...playlists, rememberAs: 'playlists' }).error?.issues).toMatchObject([
      { code: 'unrecognized_keys', keys: ['rememberAs'], path: [] },
    ]);
  });

  it.each([
    [{ id: 'x', label: 'x', checked: 'yes' }],
    [{ id: 'x', label: 'x', size: -1 }],
    [{ id: 'x', label: 'x', tracks: 31 }],
  ])('refuses the option %j', (option) => {
    expect(chooseManyRequestSchema.safeParse({ options: [option] }).success).toBe(false);
  });

  it('refuses no options at all, and a repeated id', () => {
    const options = [...playlists.options, { id: 'calm', label: 'Calm again' }];

    expect(chooseManyRequestSchema.safeParse({ options: [] }).success).toBe(false);
    expect(chooseManyRequestSchema.safeParse({ options }).error?.issues).toMatchObject([
      { path: ['options', 3, 'id'], message: 'Repeats an earlier entry' },
    ]);
  });

  it('takes at most 100 options', () => {
    const options = Array.from({ length: 101 }, (_, index) => ({ id: String(index), label: String(index) }));

    expect(chooseManyRequestSchema.safeParse({ options: options.slice(0, 100) }).success).toBe(true);
    expect(chooseManyRequestSchema.safeParse({ options }).success).toBe(false);
  });
});

describe('chooseManyResultSchema', () => {
  it('accepts the ids of the options checked, none of them, or null', () => {
    expect(chooseManyResultSchema.parse({ ids: ['road', 'old'] })).toEqual({ ids: ['road', 'old'] });
    expect(chooseManyResultSchema.parse({ ids: [] })).toEqual({ ids: [] });
    expect(chooseManyResultSchema.parse(null)).toBeNull();
  });

  it('refuses the id of one option, and an empty id', () => {
    expect(chooseManyResultSchema.safeParse({ id: 'road' }).success).toBe(false);
    expect(chooseManyResultSchema.safeParse({ ids: [''] }).success).toBe(false);
  });

  it('takes at most 100 ids', () => {
    const ids = Array.from({ length: 101 }, (_, index) => String(index));

    expect(chooseManyResultSchema.safeParse({ ids: ids.slice(0, 100) }).success).toBe(true);
    expect(chooseManyResultSchema.safeParse({ ids }).success).toBe(false);
  });
});
