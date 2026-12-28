import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { readItem } from '../src/item';

/** The recorded metadata of the item `identifier`, parsed. */
function recorded(identifier: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`./fixtures/metadata-${identifier}.json`, import.meta.url), 'utf8')) as Record<
    string,
    unknown
  >;
}

/** The formats of the files of the item `identifier` it keeps, each once, in the order the item lists them. */
function keptFormats(identifier: string): string[] {
  const read = readItem(recorded(identifier), identifier);

  return read.kind === 'item' ? [...new Set(read.item.files.map(({ format }) => format))] : [];
}

describe('readItem', () => {
  it('reads the item, its title, its kind and the files of it a user saves', () => {
    const read = readItem(recorded('AboutBan1935'), 'AboutBan1935');

    expect(read).toMatchObject({
      kind: 'item',
      item: { identifier: 'AboutBan1935', title: 'About Bananas', mediatype: 'movies', restricted: false },
    });
    expect(read.kind === 'item' && read.item.files.find(({ format }) => format === 'h.264')).toEqual({
      name: 'AboutBan1935.mp4',
      format: 'h.264',
      original: false,
      size: 68512128,
    });
  });

  it("leaves out the Internet Archive's records, logs, triggers, previews and recognised text, and empty files", () => {
    expect(keptFormats('AboutBan1935')).toEqual([
      'Cinepack',
      'MP3',
      'h.264',
      'MPEG2',
      'Ogg Video',
      '256Kb Real Media',
      '512Kb MPEG4',
      '64Kb Real Media',
      'HiRes MPEG4',
    ]);
    expect(keptFormats('the_raven_and_the_philosophy_of_composition_1711_librivox')).toEqual([
      'Audiobook',
      'VBR MP3',
      'Ogg Vorbis',
      '128Kbps MP3',
      '64Kbps MP3',
      'JPEG',
      'Text PDF',
      'DjVuTXT',
      'Single Page Processed JP2 ZIP',
    ]);
    expect(keptFormats('industrialevolut00wrigrich')).toEqual([
      'DjVu',
      'Text PDF',
      'Grayscale PDF',
      'DjVuTXT',
      'Single Page Processed JP2 ZIP',
      'Single Page Processed JPEG ZIP',
    ]);
  });

  it('keeps the title of a file, as of a track', () => {
    const read = readItem(
      recorded('the_raven_and_the_philosophy_of_composition_1711_librivox'),
      'the_raven_and_the_philosophy_of_composition_1711_librivox'
    );

    expect(read.kind === 'item' && read.item.files.find(({ format }) => format === 'VBR MP3')?.title).toBe(
      '00 - Foreword'
    );
  });

  it('leaves out restricted files, and tells that the item has some, or is restricted as a whole', () => {
    const metadata = { title: 'A book', mediatype: 'texts' };
    const files = [
      { name: 'book.pdf', format: 'Text PDF', source: 'derivative', size: '10', private: 'true' },
      { name: 'cover.jpg', format: 'JPEG', source: 'original', size: '5' },
    ];

    expect(readItem({ metadata, files }, 'book')).toMatchObject({
      item: { files: [{ name: 'cover.jpg' }], restricted: true },
    });
    expect(readItem({ metadata: { ...metadata, 'access-restricted-item': 'true' }, files: [] }, 'book')).toMatchObject({
      item: { files: [], restricted: true },
    });
  });

  it('reads no item from metadata without a metadata object, and an item out of view from dark metadata', () => {
    expect(readItem(recorded('wissel-no-such-item'), 'wissel-no-such-item')).toEqual({ kind: 'missing' });
    expect(readItem([], 'x')).toEqual({ kind: 'missing' });
    expect(readItem(JSON.parse('{"is_dark":true}'), 'x')).toEqual({ kind: 'dark' });
  });

  it('takes the identifier for an item with no title, and leaves out files whose fields are not text', () => {
    const read = readItem({ metadata: { mediatype: 'data' }, files: [{ name: 7, format: 'ZIP', size: '1' }] }, 'set');

    expect(read).toEqual({
      kind: 'item',
      item: {
        identifier: 'set',
        title: 'set',
        mediatype: 'data',
        metadata: { mediatype: 'data' },
        files: [],
        restricted: false,
      },
    });
  });
});
