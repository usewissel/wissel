import { describe, expect, it } from 'vitest';

import { toHttpResponse } from './http-response.js';

function response(body: Uint8Array<ArrayBuffer>, contentType?: string) {
  return toHttpResponse({
    url: 'https://archive.org/details/x',
    status: 200,
    headers: contentType === undefined ? {} : { 'content-type': contentType },
    body,
  });
}

const utf8 = (text: string) => new TextEncoder().encode(text);

describe('toHttpResponse', () => {
  it('keeps the data of the response', () => {
    const body = utf8('<h1>');
    const result = response(body, 'text/html');

    expect(result).toMatchObject({ url: 'https://archive.org/details/x', status: 200, body });
    expect(result.headers).toEqual({ 'content-type': 'text/html' });
  });

  it('reads the body as UTF-8 text when no charset is named', () => {
    expect(response(utf8('Привет')).text()).toBe('Привет');
    expect(response(utf8('Привет'), 'text/html').text()).toBe('Привет');
  });

  it.each(['text/html; charset=windows-1251', 'text/html;charset="windows-1251"', 'text/html; CHARSET=Windows-1251'])(
    'reads the body in the charset of %j',
    (contentType) => {
      const windows1251 = new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);

      expect(response(windows1251, contentType).text()).toBe('Привет');
    }
  );

  it('falls back to UTF-8 for a charset the runtime does not know', () => {
    expect(response(utf8('Привет'), 'text/html; charset=no-such-charset').text()).toBe('Привет');
  });

  it('drops a byte order mark', () => {
    expect(response(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('{}')])).text()).toBe('{}');
  });

  it('parses the body as JSON', () => {
    expect(response(utf8('{"files":[{"name":"x.mp4"}]}'), 'application/json').json()).toEqual({
      files: [{ name: 'x.mp4' }],
    });
  });

  it('throws when the body is not JSON', () => {
    expect(() => response(utf8('<h1>'), 'text/html').json()).toThrow(SyntaxError);
  });
});
