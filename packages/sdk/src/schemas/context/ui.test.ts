import { describe, expect, it } from 'vitest';

import { chooseRequestSchema, chooseResultSchema } from './ui.js';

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
