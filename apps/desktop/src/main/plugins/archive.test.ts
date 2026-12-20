import { strToU8, Zip, ZipDeflate, ZipPassThrough, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { ARCHIVE_LIMITS, readArchive } from './archive';

const MEBIBYTE = 2 ** 20;

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;

const manifest = strToU8('{"id":"example.archive"}');
const english = strToU8('{"name":"Archive"}');
const icon = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const text = strToU8('a'.repeat(4096));

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }

  return bytes;
}

/** An archive written as a stream: each entry gives its sizes after its data, and names may repeat. */
function streamedZip(
  entries: ReadonlyArray<readonly [string, Uint8Array]>,
  entry = (name: string): ZipDeflate | ZipPassThrough => new ZipDeflate(name)
) {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) {
      throw error;
    }

    chunks.push(chunk);
  });

  for (const [name, data] of entries) {
    const file = entry(name);

    zip.add(file);
    file.push(data, true);
  }

  zip.end();

  return concat(chunks);
}

/** The offsets of the headers in `zip` that start with `signature`, in the order they come. */
function headers(zip: Uint8Array, signature: number): number[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const offsets: number[] = [];

  for (let offset = 0; offset + 4 <= zip.length; offset += 1) {
    if (view.getUint32(offset, true) === signature) {
      offsets.push(offset);
    }
  }

  return offsets;
}

/** A copy of `zip` with `patch` applied to it through a view of its bytes. */
function patched(zip: Uint8Array, patch: (view: DataView, bytes: Uint8Array) => void): Uint8Array {
  const bytes = zip.slice();

  patch(new DataView(bytes.buffer), bytes);

  return bytes;
}

/** A copy of `zip` whose index gives its first entry `size` bytes once unpacked. */
function withIndexedSize(zip: Uint8Array, size: number): Uint8Array {
  return patched(zip, (view) => view.setUint32(headers(zip, CENTRAL_HEADER)[0] + 24, size, true));
}

function refusal(file: string | null, message: string) {
  return { ok: false, problems: [{ file, path: null, message }] };
}

describe('readArchive', () => {
  it('reads the files of an archive by their paths, its folders left out', () => {
    const archive = zipSync({
      'manifest.json': manifest,
      'locales': { 'en.json': english },
      'icon.png': [icon, { level: 0 }],
    });

    expect(readArchive(archive)).toEqual({
      ok: true,
      files: new Map([
        ['manifest.json', manifest],
        ['locales/en.json', english],
        ['icon.png', icon],
      ]),
    });
  });

  it.each([
    ['compressed', (name: string): ZipDeflate | ZipPassThrough => new ZipDeflate(name)],
    ['stored', (name: string): ZipDeflate | ZipPassThrough => new ZipPassThrough(name)],
  ])('reads %s entries that give their sizes after their data', (_case, entry) => {
    const archive = streamedZip(
      [
        ['manifest.json', manifest],
        ['locales/en.json', english],
      ],
      entry
    );

    expect(readArchive(archive)).toEqual({
      ok: true,
      files: new Map([
        ['manifest.json', manifest],
        ['locales/en.json', english],
      ]),
    });
  });

  it('reads an empty archive', () => {
    expect(readArchive(zipSync({}))).toEqual({ ok: true, files: new Map() });
  });

  it('refuses a file that is not a zip archive', () => {
    expect(readArchive(manifest)).toEqual(refusal(null, 'The file is not a zip archive, or the archive is damaged'));
  });

  it('refuses an archive larger than the limit', () => {
    const archive = zipSync({ 'data.bin': [new Uint8Array(MEBIBYTE), { level: 0 }] });

    expect(readArchive(archive, { ...ARCHIVE_LIMITS, archiveBytes: MEBIBYTE })).toEqual(
      refusal(null, 'The archive is larger than 1 MiB')
    );
  });

  it('refuses an archive with more entries than the limit', () => {
    const archive = zipSync({ 'manifest.json': manifest, 'icon.png': icon, 'plugin.js': text });

    expect(readArchive(archive, { ...ARCHIVE_LIMITS, entries: 2 })).toEqual(
      refusal(null, 'The archive holds more than 2 entries')
    );
  });

  it('refuses an archive whose index gives it more bytes than the limit once unpacked', () => {
    const archive = zipSync({ 'data.bin': [new Uint8Array(MEBIBYTE + 1), { level: 0 }] });

    expect(readArchive(archive, { ...ARCHIVE_LIMITS, unpackedBytes: MEBIBYTE })).toEqual(
      refusal(null, 'The archive unpacks to more than 1 MiB')
    );
  });

  it.each([
    ['../plugin.js', 'A segment of the path starts with a dot'],
    ['/plugin.js', 'The path is absolute'],
    ['__MACOSX/._manifest.json', 'A segment of the path starts with a dot'],
    ['scripts\\plugin.js', 'The path has a character that a file name cannot hold'],
    ['plugin.js.', 'A segment of the path ends with a dot or a space'],
  ])('refuses the entry %j', (name, message) => {
    const archive = zipSync({ 'manifest.json': manifest, [name]: text });

    expect(readArchive(archive)).toEqual(refusal(name, message));
  });

  it('refuses an entry that repeats an earlier one', () => {
    const archive = streamedZip([
      ['manifest.json', manifest],
      ['manifest.json', english],
    ]);

    expect(readArchive(archive)).toEqual(refusal('manifest.json', 'Repeats an earlier entry'));
  });

  it.each([
    ['Icon.png', 'icon.png', 'icon.png', 'Icon.png'],
    ['caf\u00e9.txt', 'cafe\u0301.txt', 'cafe\u0301.txt', 'caf\u00e9.txt'],
    ['Locales/en.json', 'locales/de.json', 'locales', 'Locales'],
  ])('refuses %j next to %j, the same name to a file system that ignores case', (first, second, file, earlier) => {
    const archive = zipSync({ [first]: text, [second]: text });

    expect(readArchive(archive)).toEqual(
      refusal(file, `Is the same name as ${earlier} once case and Unicode normalization are ignored`)
    );
  });

  it('refuses a name of a file and of a folder at once', () => {
    const archive = zipSync({ 'locales': english, 'locales/en.json': english });

    expect(readArchive(archive)).toEqual(refusal('locales', 'Is the name of a file and of a folder at once'));
  });

  it('refuses an entry compressed with a method other than deflate', () => {
    const archive = patched(zipSync({ 'manifest.json': manifest }), (view, bytes) =>
      view.setUint16(headers(bytes, CENTRAL_HEADER)[0] + 10, 12, true)
    );

    expect(readArchive(archive)).toEqual(
      refusal('manifest.json', 'The entry is compressed with a method other than deflate')
    );
  });

  it.each([0, 6] as const)('stops at an entry, at level %i, that unpacks to more than the index says', (level) => {
    const archive = withIndexedSize(zipSync({ 'plugin.js': [text, { level }] }), 100);

    expect(readArchive(archive)).toEqual(
      refusal('plugin.js', "The entry unpacks to more than the archive's index says")
    );
  });

  it('refuses an entry that unpacks to less than the index says', () => {
    const archive = withIndexedSize(zipSync({ 'plugin.js': text }), text.length + 1);

    expect(readArchive(archive)).toEqual(
      refusal('plugin.js', "The entry unpacks to less than the archive's index says")
    );
  });

  it('refuses an entry that the index does not list', () => {
    const archive = patched(zipSync({ 'manifest.json': manifest }), (_view, bytes) =>
      bytes.set(strToU8('manifesT.json'), headers(bytes, LOCAL_HEADER)[0] + 30)
    );

    expect(readArchive(archive)).toEqual(
      refusal('manifesT.json', "The entry is not in the archive's index, or not there once")
    );
  });

  it('refuses an archive whose index lists an entry that is not in it', () => {
    const archive = patched(zipSync({ 'manifest.json': manifest, 'plugin.js': text }), (view, bytes) =>
      view.setUint32(headers(bytes, LOCAL_HEADER)[1], 0, true)
    );

    expect(readArchive(archive)).toEqual(
      refusal('plugin.js', "The entry is in the archive's index but not in the archive")
    );
  });

  it('refuses an entry whose compressed data does not unpack', () => {
    const archive = patched(zipSync({ 'plugin.js': text }), (_view, bytes) => {
      bytes[headers(bytes, LOCAL_HEADER)[0] + 30 + 'plugin.js'.length] = 0xff;
    });

    expect(readArchive(archive)).toEqual(refusal('plugin.js', 'The entry cannot be unpacked'));
  });
});
