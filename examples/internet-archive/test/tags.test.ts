import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { readItem } from '../src/item';
import type { Item, ItemFile } from '../src/item';
import { fileTags, itemCover, takesTags } from '../src/tags';

const ALBUM = 'the_raven_and_the_philosophy_of_composition_1711_librivox';

type Json = Record<string, unknown>;

/** The recorded item of an album, read with `change` made to its metadata first. */
function album(change: (json: Json) => Json = (json) => json): Item {
  const json = JSON.parse(readFileSync(new URL(`./fixtures/metadata-${ALBUM}.json`, import.meta.url), 'utf8')) as Json;
  const read = readItem(change(json), ALBUM);

  if (read.kind !== 'item') {
    throw new Error(`The metadata read as ${read.kind}`);
  }

  return read.item;
}

/** The recorded item of an album, with `fields` over the item's metadata. */
function albumWith(fields: Json): Item {
  return album((json) => ({ ...json, metadata: { ...(json.metadata as Json), ...fields } }));
}

/** The file `name` of `item`. */
function fileOf(item: Item, name: string): ItemFile {
  const file = item.files.find((candidate) => candidate.name === name);

  if (!file) {
    throw new Error(`The item has no file ${name}`);
  }

  return file;
}

/** A file of an item that the metadata tell nothing of as of a track, with `fields` over it. */
function track(fields: Partial<ItemFile> = {}): ItemFile {
  return { name: 'track.mp3', format: 'VBR MP3', original: false, size: 1, ...fields };
}

describe('takesTags', () => {
  it.each(['track.mp3', 'Album/track.MP3', 'track.m4a'])('takes %j', (name) => {
    expect(takesTags(name)).toBe(true);
  });

  it.each(['track.ogg', 'track.flac', 'film.mp4', 'book.m4b', 'track.mp3.txt', 'mp3'])('leaves %j be', (name) => {
    expect(takesTags(name)).toBe(false);
  });
});

describe('fileTags', () => {
  it('gives a track of an album the tags its metadata and those of the item tell', () => {
    const item = album();

    expect(fileTags(item, fileOf(item, 'ravenphilosophy_02_poe.mp3'))).toEqual({
      title: '02 - The Raven',
      artist: 'Edgar Allan Poe',
      album: 'The Raven and The Philosophy Of Composition',
      albumArtist: 'Edgar Allan Poe',
      track: { number: 3 },
      date: '2017-11-10',
      genre: 'speech',
    });
  });

  it("takes a file's artist, or else its creator, or else the item's, and its album, or else the item's title", () => {
    const item = albumWith({ creator: ['Edgar Allan Poe', 'LibriVox'] });

    expect(fileTags(item, track({ artist: 'A reader', creator: 'A writer', album: 'An album' }))).toMatchObject({
      artist: 'A reader',
      album: 'An album',
    });
    expect(fileTags(item, track({ creator: 'A writer' }))).toMatchObject({ artist: 'A writer' });
    expect(fileTags(item, track())).toMatchObject({
      artist: 'Edgar Allan Poe; LibriVox',
      album: 'The Raven and The Philosophy Of Composition',
      albumArtist: 'Edgar Allan Poe; LibriVox',
    });
  });

  it.each([
    ['3', { number: 3 }],
    ['03', { number: 3 }],
    ['3/12', { number: 3, total: 12 }],
    [' 3 / 12 ', { number: 3, total: 12 }],
    ['3/0', { number: 3 }],
    ['3/70000', { number: 3 }],
    ['65535/65535', { number: 65_535, total: 65_535 }],
    ['0', undefined],
    ['70000', undefined],
    ['A1', undefined],
    ['3-12', undefined],
  ])('reads the track and the disc %j as %j', (text, position) => {
    const tags = fileTags(album(), track({ track: text, disc: text }));

    expect(tags?.track).toEqual(position);
    expect(tags?.disc).toEqual(position);
  });

  it.each([
    [{ date: '1845' }, '1845'],
    [{ date: '2024-02-29' }, '2024-02-29'],
    [{ date: '2017-11', year: '2017' }, '2017'],
    [{ date: '2023-02-29', year: '2023' }, '2023'],
    [{ date: '[1925]' }, undefined],
    [{ date: '1925-ish', year: 'c. 1925' }, undefined],
  ])("takes the item's date or year %j as %j", (fields, date) => {
    const item = albumWith({ date: undefined, year: undefined, ...fields });

    expect(fileTags(item, track())?.date).toBe(date);
  });

  it('cuts a text to 300 characters and turns its control characters and lone surrogates to spaces', () => {
    const tags = fileTags(album(), track({ title: `Two\nlines\u0000and a\ud800half ${'x'.repeat(400)}` }));

    expect(tags?.title).toMatch(/^Two lines and a half x+…$/);
    expect(tags?.title).toHaveLength(300);
  });

  it('leaves no half of a character the cut splits, and gives no tags when the metadata tell none', () => {
    const untold = albumWith({ title: '\u0001', creator: undefined, date: undefined, year: undefined });

    expect(fileTags(untold, track({ title: `${'x'.repeat(298)}🎵 and more` }))?.title).toBe(`${'x'.repeat(298)} …`);
    expect(fileTags(untold, track())).toBeUndefined();
  });
});

describe('itemCover', () => {
  it('takes the first image the uploader gave as a JPEG or a PNG, and none the Internet Archive made', () => {
    expect(itemCover(album())?.name).toBe('ravenphilosophy_1711.jpg');
    expect(
      itemCover(album((json) => ({ ...json, files: (json.files as Json[]).filter(({ format }) => format !== 'JPEG') })))
    ).toBeUndefined();
  });

  it('takes a PNG, and passes over an image larger than the host takes', () => {
    const item = album((json) => ({
      ...json,
      files: [
        { name: 'scan.jpg', format: 'JPEG', source: 'original', size: String(16 * 2 ** 20 + 1) },
        { name: 'cover.png', format: 'PNG', source: 'original', size: String(16 * 2 ** 20) },
      ],
    }));

    expect(itemCover(item)?.name).toBe('cover.png');
  });
});
