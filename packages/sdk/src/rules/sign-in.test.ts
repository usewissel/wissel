import { describe, expect, it } from 'vitest';

import { signInPage } from './sign-in.js';

const LOGIN = 'https://archive.org/account/login';

const OTHER = 'https://login.archive.org/';

describe('signInPage', () => {
  it('gives the first page when the plugin names none', () => {
    expect(signInPage([LOGIN, OTHER])).toBe(LOGIN);
  });

  it('gives the page asked for, as the manifest writes it, once both are written as URL writes them', () => {
    expect(signInPage([LOGIN, OTHER], OTHER)).toBe(OTHER);
    expect(signInPage([LOGIN, OTHER], 'https://LOGIN.archive.org')).toBe(OTHER);
    expect(signInPage([LOGIN, OTHER], 'https://archive.org:443/account/login')).toBe(LOGIN);
  });

  it.each([
    ['no page is declared', [], undefined],
    ['the page is not among them', [LOGIN], 'https://archive.org/account/signup'],
    ['the page is no address', [LOGIN], 'account/login'],
  ])('gives nothing when %s', (_case, pages, page) => {
    expect(signInPage(pages, page)).toBeUndefined();
  });
});
