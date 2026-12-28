import { describe, expect, it } from 'vitest';

import { fileName, mediaType } from '../src/response';

describe('mediaType', () => {
  it('gives the media type without its parameters, in lower case', () => {
    expect(mediaType({ 'content-type': 'Text/HTML; charset=utf-8' })).toBe('text/html');
  });

  it('gives none without a Content-Type, or with an empty one', () => {
    expect(mediaType({})).toBeUndefined();
    expect(mediaType({ 'content-type': '' })).toBeUndefined();
  });
});

describe('fileName', () => {
  const disposition = (value: string) => ({ 'content-disposition': value });

  it('takes the name of a script serving the file from its media type', () => {
    expect(fileName('https://example.com/download.php?id=1', {}, 'application/pdf')).toBe('download.pdf');
    expect(fileName('https://example.com/GET.ASPX', {}, 'video/mp4')).toBe('GET.mp4');
  });

  it('keeps an extension the name has, whatever the media type', () => {
    expect(fileName('https://example.com/film.mkv', {}, 'video/mp4')).toBe('film.mkv');
    expect(fileName('https://example.com/backup.tar.gz', {}, 'application/octet-stream')).toBe('backup.tar.gz');
  });

  it('keeps a name with no extension as it is when it does not know the media type', () => {
    expect(fileName('https://example.com/files/1234', {}, 'application/octet-stream')).toBe('1234');
    expect(fileName('https://example.com/files/1234', {}, undefined)).toBe('1234');
  });

  it("names a file at the site's root after the site, with the extension of its media type", () => {
    expect(fileName('https://example.org/', {}, 'application/zip')).toBe('example.org.zip');
  });

  it('decodes the last segment of the path, and keeps one that does not decode as it is', () => {
    expect(fileName('https://example.com/%D0%BA%D0%BD%D0%B8%D0%B3%D0%B0.pdf', {}, undefined)).toBe('книга.pdf');
    expect(fileName('https://example.com/x%E0.pdf', {}, undefined)).toBe('x%E0.pdf');
  });

  it('reads filename* in ISO-8859-1, and falls back to filename when filename* does not decode', () => {
    expect(
      fileName('https://example.com/x', disposition("attachment; filename*=iso-8859-1'fr'%E9t%E9.txt"), undefined)
    ).toBe('été.txt');
    expect(
      fileName(
        'https://example.com/x',
        disposition('attachment; filename="plain.txt"; filename*=UTF-8\'\'%E0%A4%A'),
        undefined
      )
    ).toBe('plain.txt');
  });

  it('undoes the escapes of a quoted filename, and makes it a name every desktop system takes', () => {
    expect(fileName('https://example.com/x', disposition('attachment; filename="a \\"b\\".txt"'), undefined)).toBe(
      'a _b_.txt'
    );
  });

  it('keeps of a filename with a path its last segment alone', () => {
    expect(
      fileName('https://example.com/x', disposition('attachment; filename="..\\\\..\\\\evil.exe"'), undefined)
    ).toBe('evil.exe');
    expect(fileName('https://example.com/x', disposition('attachment; filename=../../notes.txt'), undefined)).toBe(
      'notes.txt'
    );
  });

  it('takes the address when Content-Disposition names no file', () => {
    expect(fileName('https://example.com/film.mp4', disposition('inline'), undefined)).toBe('film.mp4');
  });
});
