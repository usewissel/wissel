import { describe, expect, it } from 'vitest';

import { manifestSchema, pluginIdSchema } from './manifest.js';

const minimal = {
  id: 'example.archive',
  version: '1.2.0',
  apiVersion: '^0.1.0',
  main: 'plugin.js',
  icon: 'icon.png',
  locales: 'locales',
  defaultLocale: 'en',
  name: '%name%',
  description: '%description%',
  matches: ['https://archive.org/details/*'],
  permissions: { sites: ['archive.org', '*.archive.org'] },
};

const manifest = {
  $schema: './node_modules/@wissel/sdk/manifest.schema.json',
  ...minimal,
  probe: false,
  permissions: {
    ...minimal.permissions,
    signIn: [{ url: 'https://archive.org/account/login' }],
    tools: ['ffmpeg'],
  },
  screen: false,
  settings: [
    {
      key: 'quality',
      type: 'choice',
      label: '%settings.quality%',
      options: [
        { value: 'best', label: '%settings.quality.best%' },
        { value: 'audio', label: '%settings.quality.audio%' },
      ],
      default: 'best',
    },
  ],
};

function issuesOf(input: unknown) {
  return manifestSchema.safeParse(input).error?.issues ?? [];
}

function withPermissions(permissions: object) {
  return { ...manifest, permissions: { ...manifest.permissions, ...permissions } };
}

describe('manifestSchema', () => {
  it('accepts a full manifest as it is', () => {
    expect(manifestSchema.parse(manifest)).toEqual(manifest);
  });

  it('fills in the defaults of a minimal manifest', () => {
    expect(manifestSchema.parse(minimal)).toEqual({
      ...minimal,
      probe: false,
      screen: false,
      settings: [],
      permissions: { ...minimal.permissions, signIn: [], tools: [] },
    });
  });

  it('refuses a key it does not know, such as a misspelt one', () => {
    const { permissions, ...rest } = manifest;

    expect(issuesOf({ ...rest, permisions: permissions })).toContainEqual(
      expect.objectContaining({ code: 'unrecognized_keys', keys: ['permisions'] })
    );
  });

  it.each(['id', 'version', 'apiVersion', 'main', 'icon', 'locales', 'defaultLocale', 'name', 'description'])(
    'refuses a manifest without %s',
    (key) => {
      const rest = Object.fromEntries(Object.entries(manifest).filter(([name]) => name !== key));

      expect(issuesOf(rest)).toContainEqual(expect.objectContaining({ path: [key] }));
    }
  );

  it.each(['1.2.0', '0.0.1', '1.0.0-beta.1', '1.0.0+build.5', '1.0.0-rc.1+build.5'])(
    'accepts the version %j',
    (version) => {
      expect(issuesOf({ ...manifest, version })).toEqual([]);
    }
  );

  it.each(['1.2', 'v1.2.0', '01.2.0', '1.2.0-', '1.2.0-01', ''])('refuses the version %j', (version) => {
    expect(issuesOf({ ...manifest, version })).toMatchObject([{ path: ['version'] }]);
  });

  it.each(['^0.1.0', '^1.4.0', '^10.20.0'])('accepts the API version %j', (apiVersion) => {
    expect(issuesOf({ ...manifest, apiVersion })).toEqual([]);
  });

  it.each(['^1.4.2', '1.4.0', '>=1.4.0', '*', '^1.4', '~1.4.0', '^1.4.0-beta.1', '^01.4.0', '^1.4.0 || ^2.0.0'])(
    'refuses the API version %j',
    (apiVersion) => {
      expect(issuesOf({ ...manifest, apiVersion })).toMatchObject([{ path: ['apiVersion'] }]);
    }
  );

  it.each(['main', 'icon', 'locales'])('refuses a %s path that climbs out of the archive', (key) => {
    expect(issuesOf({ ...manifest, [key]: '../outside' })).toMatchObject([
      { path: [key], message: 'A segment of the path starts with a dot' },
    ]);
  });

  it('refuses a default language that is not a language tag in its canonical case', () => {
    expect(issuesOf({ ...manifest, defaultLocale: 'pt-br' })).toMatchObject([{ path: ['defaultLocale'] }]);
  });

  it.each(['name', 'description'])('refuses a %s that is text rather than a reference to a text', (key) => {
    expect(issuesOf({ ...manifest, [key]: 'Internet Archive' })).toMatchObject([{ path: [key] }]);
  });

  describe('matches', () => {
    it.each([
      [['*']],
      [['https://archive.org/details/:id']],
      [['https://archive.org/details/*', 'https://*.archive.org/details/*']],
      [['https://archive.org/details/*?output=json']],
    ])('accepts %j', (matches) => {
      expect(issuesOf({ ...manifest, matches })).toEqual([]);
    });

    it('refuses no patterns at all', () => {
      expect(issuesOf({ ...manifest, matches: [] })).toMatchObject([{ path: ['matches'] }]);
    });

    it('refuses * next to other patterns', () => {
      expect(issuesOf({ ...manifest, matches: ['*', 'https://archive.org/*'] })).toMatchObject([
        { path: ['matches'], message: '* stands for everything and must be the only entry' },
      ]);
    });

    it.each(['archive.org/details/*', '/details/*', 'https://archive.org/(', ''])(
      'refuses %j, which is not a URLPattern',
      (pattern) => {
        expect(issuesOf({ ...manifest, matches: [pattern] })).toMatchObject([
          { path: ['matches', 0], message: 'The pattern is not a valid URLPattern' },
        ]);
      }
    );

    it.each(['https://archive.org/details/:id(\\d+)', 'https://archive.org/(a+)+b'])(
      'refuses %j, which has a regular expression group',
      (pattern) => {
        expect(issuesOf({ ...manifest, matches: [pattern] })).toMatchObject([
          { path: ['matches', 0], message: 'The pattern has a regular expression group' },
        ]);
      }
    );

    it('refuses a repeated pattern', () => {
      expect(issuesOf({ ...manifest, matches: ['https://archive.org/*', 'https://archive.org/*'] })).toMatchObject([
        { path: ['matches', 1], message: 'Repeats an earlier entry' },
      ]);
    });
  });

  describe('permissions', () => {
    it('accepts no sites, every site, or a list of sites', () => {
      expect(issuesOf(withPermissions({ sites: [], signIn: [] }))).toEqual([]);
      expect(issuesOf(withPermissions({ sites: ['*'] }))).toEqual([]);
      expect(issuesOf(withPermissions({ sites: ['archive.org', '*.archive.org', 'xn--80aswg.xn--p1ai'] }))).toEqual([]);
    });

    it('accepts localhost and IP addresses, local and public', () => {
      const sites = ['localhost', '127.0.0.1', '192.168.1.10', '8.8.8.8', '[::1]', '[fd00::1]', '[2606:4700::1111]'];

      expect(issuesOf(withPermissions({ sites, signIn: [] }))).toEqual([]);
    });

    it.each([
      'Archive.org',
      '*.org',
      'https://archive.org',
      'archive.org:8080',
      'LOCALHOST',
      '127.1',
      '010.0.0.1',
      '256.0.0.1',
      '::1',
      '[::1]:80',
      '[]',
      '[127.0.0.1]',
    ])('refuses the site %j', (site) => {
      expect(issuesOf(withPermissions({ sites: [site], signIn: [] }))).toMatchObject([
        { path: ['permissions', 'sites', 0] },
      ]);
    });

    it('refuses an IPv6 address not written as a URL writes it', () => {
      expect(issuesOf(withPermissions({ sites: ['[0:0::1]'], signIn: [] }))).toMatchObject([
        { path: ['permissions', 'sites', 0], message: 'A URL writes this address as [::1]' },
      ]);
    });

    it.each(['foo.localhost', '*.foo.localhost'])('refuses the name under localhost %j', (site) => {
      expect(issuesOf(withPermissions({ sites: [site], signIn: [] }))).toMatchObject([
        {
          path: ['permissions', 'sites', 0],
          message: "A name under localhost is the user's own computer, which the sites declare as localhost",
        },
      ]);
    });

    it('accepts localhost and local addresses next to *', () => {
      expect(issuesOf(withPermissions({ sites: ['*', 'localhost', '192.168.1.10', '[::1]'] }))).toEqual([]);
    });

    it('refuses a name or a public address next to *', () => {
      const message =
        '* stands for every public site; only localhost and addresses outside the public internet may stand beside it';

      expect(issuesOf(withPermissions({ sites: ['*', 'archive.org', 'localhost', '8.8.8.8'] }))).toMatchObject([
        { path: ['permissions', 'sites', 1], message },
        { path: ['permissions', 'sites', 3], message },
      ]);
    });

    it('refuses a repeated site', () => {
      expect(issuesOf(withPermissions({ sites: ['archive.org', 'archive.org'], signIn: [] }))).toMatchObject([
        { path: ['permissions', 'sites', 1], message: 'Repeats an earlier entry' },
      ]);
    });

    it('accepts a sign-in page on a site the plugin declares, a subdomain included', () => {
      expect(issuesOf(withPermissions({ signIn: [{ url: 'https://login.archive.org/' }] }))).toEqual([]);
    });

    it('refuses a sign-in page on a site the plugin does not declare', () => {
      expect(issuesOf(withPermissions({ signIn: [{ url: 'https://accounts.example.com/login' }] }))).toMatchObject([
        { path: ['permissions', 'signIn', 0, 'url'], message: 'The sign-in page is not on a site the plugin declares' },
      ]);
    });

    it('refuses a sign-in page that is not https', () => {
      expect(issuesOf(withPermissions({ signIn: [{ url: 'http://archive.org/account/login' }] }))).toMatchObject([
        { path: ['permissions', 'signIn', 0, 'url'] },
      ]);
    });

    it('refuses a tool the host does not ship, and a repeated one', () => {
      expect(issuesOf(withPermissions({ tools: ['yt-dlp'] }))).toMatchObject([{ path: ['permissions', 'tools', 0] }]);
      expect(issuesOf(withPermissions({ tools: ['ffmpeg', 'ffmpeg'] }))).toMatchObject([
        { path: ['permissions', 'tools', 1], message: 'Repeats an earlier entry' },
      ]);
    });

    it('requires the sites to be declared', () => {
      expect(issuesOf({ ...manifest, permissions: {} })).toMatchObject([{ path: ['permissions', 'sites'] }]);
    });
  });

  it('checks the settings', () => {
    const [quality] = manifest.settings;

    expect(issuesOf({ ...manifest, settings: [{ ...quality, default: 'worst' }] })).toMatchObject([
      { path: ['settings', 0, 'default'] },
    ]);
  });
});

describe('pluginIdSchema', () => {
  it.each(['example.archive', 'my-publisher.my-plugin', '9gag.video', 'a.b'])('accepts %j', (id) => {
    expect(pluginIdSchema.safeParse(id).success).toBe(true);
  });

  it.each([
    'example',
    'example.archive.extra',
    'Example.archive',
    'ex_ample.archive',
    '-example.archive',
    'example-.archive',
    'example..archive',
    '.archive',
    'example.',
    'пример.archive',
    'example.archive-1.2.0',
    `${'a'.repeat(32)}.${'b'.repeat(32)}`,
    '',
  ])('refuses %j', (id) => {
    expect(pluginIdSchema.safeParse(id).success).toBe(false);
  });
});
