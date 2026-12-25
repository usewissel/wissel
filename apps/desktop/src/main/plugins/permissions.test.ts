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
      localSites: [],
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
      localSites: [],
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

  it('puts the sites on the computer and in the local network apart, in the order they are declared', () => {
    const requested: Permissions = { sites: ['*', 'localhost', '192.168.1.10', '[::1]'], signIn: [], tools: [] };

    expect(markPermissions(undefined, requested)).toMatchObject({
      sites: [{ value: '*', added: false }],
      localSites: [
        { value: 'localhost', added: false },
        { value: '192.168.1.10', added: false },
        { value: '[::1]', added: false },
      ],
    });
  });

  it('marks a local site as added unless it was granted itself, since * covers none', () => {
    const everySite: Permissions = { sites: ['*', 'localhost'], signIn: [], tools: [] };
    const requested: Permissions = { sites: ['*', 'localhost', '192.168.1.10'], signIn: [], tools: [] };

    expect(markPermissions(everySite, requested)).toMatchObject({
      sites: [{ value: '*', added: false }],
      localSites: [
        { value: 'localhost', added: false },
        { value: '192.168.1.10', added: true },
      ],
    });
  });
});

describe('asksForMore', () => {
  it('tells whether a plugin asks for a permission it was not granted', () => {
    expect(asksForMore(granted, granted)).toBe(false);
    expect(asksForMore(granted, { ...granted, sites: ['archive.org'] })).toBe(false);
    expect(asksForMore(granted, { ...granted, tools: ['ffmpeg'] })).toBe(true);
    expect(asksForMore(granted, { ...granted, sites: ['*'] })).toBe(true);
    expect(asksForMore({ ...granted, sites: ['*'] }, { ...granted, sites: ['*', 'localhost'] })).toBe(true);
  });
});
