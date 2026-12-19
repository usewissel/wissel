import { describe, expect, it } from 'vitest';

import { SITE_PATTERN, sitesAllow } from './sites.js';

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
