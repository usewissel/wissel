import { describe, expect, it } from 'vitest';

import { SITE_PATTERN, sitesAllow, sitesCover } from './sites.js';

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

  it('allows any host for *', () => {
    expect(sitesAllow(['*'], 'example.com')).toBe(true);
    expect(sitesAllow(['*'], '127.0.0.1')).toBe(true);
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
});
