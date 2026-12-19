import { describe, expect, it } from 'vitest';

import { httpsUrlSchema, httpUrlSchema, relativePathSchema } from './common.js';

describe('relativePathSchema', () => {
  it('accepts a path inside the folder', () => {
    expect(relativePathSchema.parse('Archive/video.mp4')).toBe('Archive/video.mp4');
  });

  it('refuses a path that climbs out of the folder, saying why', () => {
    const result = relativePathSchema.safeParse('../outside.mp4');

    expect(result.success).toBe(false);
    expect(result.error?.issues).toMatchObject([{ message: 'A segment of the path starts with a dot' }]);
  });

  it('refuses what is not a string', () => {
    expect(relativePathSchema.safeParse(42).success).toBe(false);
  });
});

describe('httpsUrlSchema', () => {
  it.each(['https://archive.org/account/login', 'https://archive.org', 'https://archive.org:8443/a?b=c#d'])(
    'accepts %j as it is',
    (url) => {
      expect(httpsUrlSchema.parse(url)).toBe(url);
    }
  );

  it.each([
    'http://archive.org/account/login',
    'HTTPS://archive.org/',
    'https:archive.org/account/login',
    'https:/archive.org/account/login',
    'https:\\\\archive.org/account/login',
    'https://archive.org\\account\\login',
    ' https://archive.org/',
    'https://archive.org/ ',
    'https://archive.org/\taccount',
    'https://arch\nive.org/',
    'https://archive.org/\u0001',
    'https://',
    'https://[nope/',
    'archive.org',
  ])('refuses %j', (url) => {
    expect(httpsUrlSchema.safeParse(url).success).toBe(false);
  });
});

describe('httpUrlSchema', () => {
  it.each(['http://archive.org/details/x', 'https://archive.org/details/x', 'http://127.0.0.1:8080/'])(
    'accepts %j as it is',
    (url) => {
      expect(httpUrlSchema.parse(url)).toBe(url);
    }
  );

  it.each(['ftp://archive.org/x', 'file:///etc/passwd', 'data:text/plain,x', 'http:archive.org', 'http://a.org/\nx'])(
    'refuses %j',
    (url) => {
      expect(httpUrlSchema.safeParse(url).success).toBe(false);
    }
  );
});
