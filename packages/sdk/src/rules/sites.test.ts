import { describe, expect, it } from 'vitest';

import { isLocalSite, SITE_PATTERN, sitesAllow, sitesAllowAddress, sitesCover } from './sites.js';

describe('SITE_PATTERN', () => {
  it.each(['archive.org', '*.archive.org', 'ia800.us.archive.org', 'a-b.co.uk', 'xn--80aswg.xn--p1ai', '9gag.com'])(
    'accepts %j',
    (site) => {
      expect(SITE_PATTERN.test(site)).toBe(true);
    }
  );

  it.each([
    'Archive.org',
    'org',
    'localhost',
    '*.org',
    '*',
    '127.0.0.1',
    '[::1]',
    'https://archive.org',
    'archive.org/details',
    'archive.org:8080',
    'archive.org.',
    'a*.archive.org',
    '*.*.archive.org',
    'archive.*.org',
    '-a.org',
    'a-.org',
    'a_b.org',
    'архив.рф',
  ])('refuses %j', (site) => {
    expect(SITE_PATTERN.test(site)).toBe(false);
  });
});

describe('sitesAllow', () => {
  it('allows the exact host name it lists', () => {
    expect(sitesAllow(['archive.org'], 'archive.org')).toBe(true);
    expect(sitesAllow(['archive.org'], 'www.archive.org')).toBe(false);
  });

  it('allows subdomains of any depth for *., but not the name itself', () => {
    expect(sitesAllow(['*.archive.org'], 'www.archive.org')).toBe(true);
    expect(sitesAllow(['*.archive.org'], 'ia800.us.archive.org')).toBe(true);
    expect(sitesAllow(['*.archive.org'], 'archive.org')).toBe(false);
  });

  it('does not allow a name that only ends with the same letters', () => {
    expect(sitesAllow(['*.archive.org'], 'evilarchive.org')).toBe(false);
    expect(sitesAllow(['archive.org'], 'evilarchive.org')).toBe(false);
  });

  it('allows every name and every public address for *', () => {
    expect(sitesAllow(['*'], 'example.com')).toBe(true);
    expect(sitesAllow(['*'], '8.8.8.8')).toBe(true);
    expect(sitesAllow(['*'], '[2606:4700::1111]')).toBe(true);
  });

  it.each([
    'localhost',
    'localhost.',
    'foo.localhost',
    'foo.localhost.',
    '127.0.0.1',
    '192.168.1.1',
    '[::1]',
    '[fe80::1]',
    '[::ffff:7f00:1]',
  ])('does not allow %j for *', (hostname) => {
    expect(sitesAllow(['*'], hostname)).toBe(false);
  });

  it('allows a declared address, or localhost, alone', () => {
    expect(sitesAllow(['192.168.1.10'], '192.168.1.10')).toBe(true);
    expect(sitesAllow(['192.168.1.10'], '192.168.1.11')).toBe(false);
    expect(sitesAllow(['[::1]'], '[::1]')).toBe(true);
    expect(sitesAllow(['[::1]'], '127.0.0.1')).toBe(false);
    expect(sitesAllow(['localhost'], 'localhost')).toBe(true);
    expect(sitesAllow(['localhost'], '127.0.0.1')).toBe(false);
    expect(sitesAllow(['localhost'], 'foo.localhost')).toBe(false);
  });

  it('allows the local sites declared next to *', () => {
    const sites = ['*', 'localhost', '192.168.1.10'];

    expect(sitesAllow(sites, 'example.com')).toBe(true);
    expect(sitesAllow(sites, 'localhost')).toBe(true);
    expect(sitesAllow(sites, '192.168.1.10')).toBe(true);
    expect(sitesAllow(sites, '192.168.1.11')).toBe(false);
  });

  it('compares exactly, so a trailing dot is another name', () => {
    expect(sitesAllow(['archive.org'], 'archive.org.')).toBe(false);
    expect(sitesAllow(['*.archive.org'], 'www.archive.org.')).toBe(false);
  });

  it('allows nothing for an empty host name or no sites', () => {
    expect(sitesAllow(['*'], '')).toBe(false);
    expect(sitesAllow([], 'archive.org')).toBe(false);
  });

  it('takes host names as URL gives them', () => {
    expect(sitesAllow(['xn--80aswg.xn--p1ai'], new URL('https://САЙТ.рф/').hostname)).toBe(true);
    expect(sitesAllow(['archive.org'], new URL('https://ARCHIVE.org/').hostname)).toBe(true);
  });
});

describe('sitesCover', () => {
  it('covers every site, * included, with *', () => {
    expect(sitesCover(['*'], 'archive.org')).toBe(true);
    expect(sitesCover(['*'], '*.archive.org')).toBe(true);
    expect(sitesCover(['*'], '*')).toBe(true);
  });

  it('does not cover * with a list of sites', () => {
    expect(sitesCover(['archive.org', '*.archive.org'], '*')).toBe(false);
  });

  it('covers a name with the same name, or with *. of a name above it, but not with *. of the name itself', () => {
    expect(sitesCover(['archive.org'], 'archive.org')).toBe(true);
    expect(sitesCover(['*.archive.org'], 'www.archive.org')).toBe(true);
    expect(sitesCover(['*.archive.org'], 'archive.org')).toBe(false);
  });

  it('covers *. of a name with *. of the same name or of a name above it', () => {
    expect(sitesCover(['*.archive.org'], '*.archive.org')).toBe(true);
    expect(sitesCover(['*.archive.org'], '*.us.archive.org')).toBe(true);
  });

  it('does not cover *. of a name with the name, its subdomains, or *. of a name below it', () => {
    expect(sitesCover(['archive.org'], '*.archive.org')).toBe(false);
    expect(sitesCover(['archive.org', 'www.archive.org'], '*.archive.org')).toBe(false);
    expect(sitesCover(['*.us.archive.org'], '*.archive.org')).toBe(false);
  });

  it('does not cover a name that only ends with the same letters', () => {
    expect(sitesCover(['*.archive.org'], 'evilarchive.org')).toBe(false);
    expect(sitesCover(['*.archive.org'], '*.evilarchive.org')).toBe(false);
  });

  it('covers nothing with no sites', () => {
    expect(sitesCover([], 'archive.org')).toBe(false);
  });

  it('covers a public address, but not localhost or a local address, with *', () => {
    expect(sitesCover(['*'], '8.8.8.8')).toBe(true);
    expect(sitesCover(['*'], 'localhost')).toBe(false);
    expect(sitesCover(['*'], '127.0.0.1')).toBe(false);
    expect(sitesCover(['*'], '[::1]')).toBe(false);
    expect(sitesCover(['*'], '192.168.1.10')).toBe(false);
  });

  it('covers an address or localhost with itself alone', () => {
    expect(sitesCover(['192.168.1.10'], '192.168.1.10')).toBe(true);
    expect(sitesCover(['192.168.1.11'], '192.168.1.10')).toBe(false);
    expect(sitesCover(['*.example.com'], '192.168.1.10')).toBe(false);
    expect(sitesCover(['*', 'localhost'], 'localhost')).toBe(true);
    expect(sitesCover(['127.0.0.1'], 'localhost')).toBe(false);
  });
});

describe('sitesAllowAddress', () => {
  it('lets a name lead only to public addresses, declared or under *', () => {
    for (const sites of [['example.com'], ['*']]) {
      expect(sitesAllowAddress(sites, 'example.com', '93.184.215.14')).toBe(true);
      expect(sitesAllowAddress(sites, 'example.com', '2606:4700::1111')).toBe(true);
      expect(sitesAllowAddress(sites, 'example.com', '127.0.0.1')).toBe(false);
      expect(sitesAllowAddress(sites, 'example.com', '192.168.1.1')).toBe(false);
      expect(sitesAllowAddress(sites, 'example.com', 'fd00::1')).toBe(false);
    }
  });

  it('refuses a name that resolves into the local network, as DNS rebinding does', () => {
    expect(sitesAllowAddress(['*'], '127.0.0.1.nip.io', '127.0.0.1')).toBe(false);
    expect(sitesAllowAddress(['*.nip.io'], '192-168-1-1.nip.io', '192.168.1.1')).toBe(false);
  });

  it('lets a name lead to 198.18.0.0/15, the addresses of fake-ip VPN clients', () => {
    expect(sitesAllowAddress(['*'], 'example.com', '198.18.0.5')).toBe(true);
  });

  it('refuses every address of a name outside the sites', () => {
    expect(sitesAllowAddress(['archive.org'], 'example.com', '93.184.215.14')).toBe(false);
  });

  it("lets localhost lead only to the user's own computer", () => {
    expect(sitesAllowAddress(['localhost'], 'localhost', '::1')).toBe(true);
    expect(sitesAllowAddress(['localhost'], 'localhost', '127.0.0.1')).toBe(true);
    expect(sitesAllowAddress(['localhost'], 'localhost', '192.168.1.1')).toBe(false);
    expect(sitesAllowAddress(['localhost'], 'localhost', '93.184.215.14')).toBe(false);
  });

  it('lets an address lead only to itself, written as a resolver writes it', () => {
    expect(sitesAllowAddress(['192.168.1.10'], '192.168.1.10', '192.168.1.10')).toBe(true);
    expect(sitesAllowAddress(['192.168.1.10'], '192.168.1.10', '192.168.1.11')).toBe(false);
    expect(sitesAllowAddress(['[::1]'], '[::1]', '::1')).toBe(true);
    expect(sitesAllowAddress(['*'], '8.8.8.8', '8.8.8.8')).toBe(true);
  });

  it('refuses what is no address', () => {
    expect(sitesAllowAddress(['example.com'], 'example.com', 'example.org')).toBe(false);
  });
});

describe('isLocalSite', () => {
  it.each(['localhost', '127.0.0.1', '192.168.1.10', '169.254.1.1', '[::1]', '[fd00::1]'])(
    'takes %j for local',
    (site) => {
      expect(isLocalSite(site)).toBe(true);
    }
  );

  it.each(['*', 'archive.org', '*.archive.org', '8.8.8.8', '[2606:4700::1111]'])('takes %j for not local', (site) => {
    expect(isLocalSite(site)).toBe(false);
  });
});
