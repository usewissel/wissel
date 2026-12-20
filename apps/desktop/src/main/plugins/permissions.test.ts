import { describe, expect, it } from 'vitest';

import { asksForMore, markPermissions } from './permissions';
import type { Permissions } from './registry';

const granted: Permissions = {
  sites: ['archive.org', '*.archive.org'],
  signIn: [{ url: 'https://archive.org/account/login' }],
  tools: [],
};

describe('markPermissions', () => {
  it('marks nothing as added when nothing was granted before', () => {
    expect(markPermissions(undefined, granted)).toEqual({
      sites: [
        { value: 'archive.org', added: false },
        { value: '*.archive.org', added: false },
      ],
      signIn: [{ value: 'https://archive.org/account/login', added: false }],
      tools: [],
    });
  });

  it('marks the sites, sign-in pages and tools that were not granted as added', () => {
    const requested: Permissions = {
      sites: ['archive.org', 'media.archive.org', 'example.com'],
      signIn: [{ url: 'https://archive.org/account/login' }, { url: 'https://archive.org/sso' }],
      tools: ['ffmpeg'],
    };

    expect(markPermissions(granted, requested)).toEqual({
      sites: [
        { value: 'archive.org', added: false },
        { value: 'media.archive.org', added: false },
        { value: 'example.com', added: true },
      ],
      signIn: [
        { value: 'https://archive.org/account/login', added: false },
        { value: 'https://archive.org/sso', added: true },
      ],
      tools: [{ value: 'ffmpeg', added: true }],
    });
  });

  it('marks every site as added for a plugin that asks for every site and was granted some', () => {
    expect(markPermissions(granted, { sites: ['*'], signIn: [], tools: [] }).sites).toEqual([
      { value: '*', added: true },
    ]);
  });
});

describe('asksForMore', () => {
  it('tells whether a plugin asks for a permission it was not granted', () => {
    expect(asksForMore(granted, granted)).toBe(false);
    expect(asksForMore(granted, { ...granted, sites: ['archive.org'] })).toBe(false);
    expect(asksForMore(granted, { ...granted, tools: ['ffmpeg'] })).toBe(true);
    expect(asksForMore(granted, { ...granted, sites: ['*'] })).toBe(true);
  });
});
