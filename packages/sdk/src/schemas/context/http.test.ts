import { describe, expect, it } from 'vitest';

import { headersSchema, httpRequestSchema, httpResponseSchema, MAX_HTTP_BODY_BYTES } from './http.js';

describe('headersSchema', () => {
  it('accepts the headers a site checks, a User-Agent of its own included', () => {
    const headers = {
      'Referer': 'https://archive.org/details/x',
      'Origin': 'https://archive.org',
      'User-Agent': 'Mozilla/5.0',
      'Authorization': 'Bearer token',
      'Accept': 'application/json',
      'Accept-Language': 'en',
      'Range': 'bytes=0-',
      'X-Requested-With': 'XMLHttpRequest',
      'Sec-Fetch-Site': 'same-origin',
    };

    expect(headersSchema.parse(headers)).toEqual(headers);
  });

  it.each([
    'Cookie',
    'cookie',
    'COOKIE',
    'Host',
    'Content-Length',
    'Transfer-Encoding',
    'Connection',
    'Keep-Alive',
    'Upgrade',
    'TE',
    'Trailer',
    'Proxy-Authorization',
    'proxy-connection',
  ])('refuses the %s header', (name) => {
    expect(headersSchema.safeParse({ [name]: 'value' }).error?.issues).toMatchObject([
      { message: `A plugin may not set the ${name} header`, path: [name] },
    ]);
  });

  it.each(['', 'Bad Name', 'Bad:Name', 'Bad\nName', 'Заголовок', '(comment)'])('refuses the name %j', (name) => {
    expect(headersSchema.safeParse({ [name]: 'value' }).success).toBe(false);
  });

  it.each(['a\r\nX-Injected: 1', 'a\nb', 'a\u0000b', 'a\tb'])('refuses the value %j', (value) => {
    expect(headersSchema.safeParse({ Referer: value }).success).toBe(false);
  });

  it('refuses a name repeated in another case', () => {
    expect(
      headersSchema.safeParse({ 'Referer': 'https://a.org/', 'referer': 'https://b.org/' }).error?.issues
    ).toMatchObject([{ message: 'Repeats an earlier entry', path: ['referer'] }]);
  });
});

describe('httpRequestSchema', () => {
  it('accepts a bare address', () => {
    expect(httpRequestSchema.parse({ url: 'https://archive.org/metadata/x' })).toEqual({
      url: 'https://archive.org/metadata/x',
    });
  });

  it('accepts a request with a body as text or bytes', () => {
    const bytes = new Uint8Array([1, 2, 3]);

    expect(httpRequestSchema.safeParse({ url: 'https://a.org/', method: 'POST', body: 'q=1' }).success).toBe(true);
    expect(httpRequestSchema.parse({ url: 'http://a.org/', method: 'PUT', body: bytes }).body).toBe(bytes);
  });

  it.each(['ftp://a.org/x', 'file:///etc/passwd', 'javascript:alert(1)', '/relative', 'a.org/x', 'https:a.org'])(
    'refuses the address %j',
    (url) => {
      expect(httpRequestSchema.safeParse({ url }).error?.issues).toMatchObject([{ path: ['url'] }]);
    }
  );

  it.each(['get', 'TRACE', 'CONNECT'])('refuses the method %j', (method) => {
    expect(httpRequestSchema.safeParse({ url: 'https://a.org/', method }).success).toBe(false);
  });

  it.each([undefined, 'GET', 'HEAD'])('refuses a body with the method %j', (method) => {
    expect(httpRequestSchema.safeParse({ url: 'https://a.org/', method, body: 'x' }).error?.issues).toMatchObject([
      { path: ['body'] },
    ]);
  });

  it('accepts a body of 16 MiB and refuses a larger one, counting text in UTF-8', () => {
    const post = (body: string | Uint8Array) =>
      httpRequestSchema.safeParse({ url: 'https://a.org/', method: 'POST', body });
    const issue = { path: ['body'], message: 'A request carries a body of at most 16 MiB' };

    expect(post(new Uint8Array(MAX_HTTP_BODY_BYTES)).success).toBe(true);
    expect(post(new Uint8Array(MAX_HTTP_BODY_BYTES + 1)).error?.issues).toMatchObject([issue]);
    expect(post('a'.repeat(MAX_HTTP_BODY_BYTES)).success).toBe(true);
    expect(post('é'.repeat(MAX_HTTP_BODY_BYTES / 2 + 1)).error?.issues).toMatchObject([issue]);
  });

  it('refuses a body that is neither text nor bytes', () => {
    expect(httpRequestSchema.safeParse({ url: 'https://a.org/', method: 'POST', body: { q: 1 } }).success).toBe(false);
  });

  it('refuses a Cookie header', () => {
    expect(
      httpRequestSchema.safeParse({ url: 'https://a.org/', headers: { Cookie: 'session=1' } }).error?.issues
    ).toMatchObject([{ path: ['headers', 'Cookie'] }]);
  });

  it('refuses a key it does not know, such as a time limit of its own', () => {
    expect(httpRequestSchema.safeParse({ url: 'https://a.org/', timeout: 1000 }).success).toBe(false);
  });
});

describe('httpResponseSchema', () => {
  const response = {
    url: 'https://archive.org/details/x',
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: new Uint8Array([60, 104, 49, 62]),
  };

  it('accepts a response', () => {
    expect(httpResponseSchema.parse(response)).toEqual(response);
  });

  it('refuses a header name that is not in lower case', () => {
    expect(httpResponseSchema.safeParse({ ...response, headers: { 'Content-Type': 'text/html' } }).success).toBe(false);
  });

  it('refuses a Set-Cookie header', () => {
    expect(
      httpResponseSchema.safeParse({ ...response, headers: { 'set-cookie': 'session=1' } }).error?.issues
    ).toMatchObject([{ path: ['headers'], message: 'A response passes no Set-Cookie header to the plugin' }]);
  });

  it.each([99, 600, 200.5])('refuses the status %j', (status) => {
    expect(httpResponseSchema.safeParse({ ...response, status }).success).toBe(false);
  });

  it('refuses a body that is not bytes', () => {
    expect(httpResponseSchema.safeParse({ ...response, body: '<h1>' }).success).toBe(false);
  });
});
