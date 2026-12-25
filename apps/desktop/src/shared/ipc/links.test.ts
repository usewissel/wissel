import { describe, expect, it } from 'vitest';

import { calls } from './contract';
import { isWebLink, MAX_LINK_LENGTH, parseLink } from './links';

/** A link to archive.org whose `href` is `length` characters long. */
function linkOfLength(length: number): string {
  const start = 'https://archive.org/details/';

  return start + 'x'.repeat(length - start.length);
}

describe('parseLink', () => {
  it('reads nothing in empty text or whitespace', () => {
    expect(parseLink('')).toEqual({ kind: 'empty' });
    expect(parseLink(' \n\t ')).toEqual({ kind: 'empty' });
  });

  it('reads a link with the whitespace around it left out, as its href', () => {
    expect(parseLink('  HTTPS://Archive.org/details/x \n')).toEqual({
      kind: 'link',
      url: 'https://archive.org/details/x',
      count: 1,
    });
    expect(parseLink('http://archive.org/details/x')).toMatchObject({ url: 'http://archive.org/details/x' });
  });

  it('reads text with no scheme as an https link when its host has a dot in its name', () => {
    expect(parseLink('archive.org/details/x?view=theater')).toMatchObject({
      kind: 'link',
      url: 'https://archive.org/details/x?view=theater',
    });
    expect(parseLink('www.youtube.com')).toMatchObject({ url: 'https://www.youtube.com/' });
    expect(parseLink('hello')).toEqual({ kind: 'not-a-link' });
    expect(parseLink('localhost/x')).toEqual({ kind: 'not-a-link' });
  });

  it('reads no link under a scheme other than http and https', () => {
    for (const text of ['mailto:someone@archive.org', 'javascript:alert(1)', 'ftp://archive.org/x', 'file:///etc']) {
      expect(parseLink(text)).toEqual({ kind: 'not-a-link' });
    }
  });

  it('reads text with no scheme but a port as a URL under the scheme it seems to name, which is no link', () => {
    expect(parseLink('archive.org:8080/details/x')).toEqual({ kind: 'not-a-link' });
  });

  it('reads the first of several links, however whitespace parts them, telling how many there are', () => {
    expect(parseLink('https://archive.org/details/a https://archive.org/details/b\narchive.org/details/c')).toEqual({
      kind: 'link',
      url: 'https://archive.org/details/a',
      count: 3,
    });
  });

  it('reads no link in text that holds a word that is not one', () => {
    expect(parseLink('https://archive.org/details/a and more')).toEqual({ kind: 'not-a-link' });
  });

  it('reads a link longer than the limit as too long', () => {
    expect(parseLink(linkOfLength(MAX_LINK_LENGTH))).toMatchObject({ kind: 'link' });
    expect(parseLink(linkOfLength(MAX_LINK_LENGTH + 1))).toEqual({ kind: 'too-long' });
  });
});

describe('isWebLink', () => {
  it('tells an absolute http or https URL from anything else', () => {
    expect(isWebLink('https://archive.org/details/x')).toBe(true);
    expect(isWebLink('http://archive.org/')).toBe(true);
    expect(isWebLink('archive.org/details/x')).toBe(false);
    expect(isWebLink('mailto:someone@archive.org')).toBe(false);
  });
});

describe('links:match', () => {
  const args = calls['links:match'].args;

  it('takes an http or https link of at most the longest length', () => {
    expect(args.safeParse({ url: 'https://archive.org/details/x' }).success).toBe(true);
    expect(args.safeParse({ url: linkOfLength(MAX_LINK_LENGTH) }).success).toBe(true);
  });

  it('refuses a link that is longer, or not an http or https URL', () => {
    expect(args.safeParse({ url: linkOfLength(MAX_LINK_LENGTH + 1) }).success).toBe(false);
    expect(args.safeParse({ url: 'archive.org/details/x' }).success).toBe(false);
    expect(args.safeParse({ url: 'javascript:alert(1)' }).success).toBe(false);
  });
});
