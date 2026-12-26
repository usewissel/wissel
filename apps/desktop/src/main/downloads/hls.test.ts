import { createCipheriv } from 'node:crypto';
import { createHostError } from '@wissel/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PartialFile } from './files';
import { fetchPlaylist, fetchSegments, playlistAddresses } from './hls';
import type { HlsFetch, SessionRequest } from './hls';
import type { MediaPlaylist } from './playlist';
import { PlaylistError } from './playlist';
import { StatusError } from './status';

const BASE = 'https://cdn.archive.org/film';

const encoder = new TextEncoder();

/** How a request of the session is answered in a test. */
interface Answer {
  status?: number;
  body?: Uint8Array | string;
  /** The address the request reached, after its redirects; the address asked, by default. */
  url?: string;
  /** The size the response tells; the body's, by default. */
  size?: number | null;
  /** How many bytes each piece of the body holds; the whole body in one piece, by default. */
  piece?: number;
  /** What the request fails with once its body, as far as it goes, is handed over. */
  error?: Error;
}

/** The answers still to give, by the address asked, followed by its `Range`, if it has one. */
let answers: Map<string, Answer[]>;

/** The requests made, in order. */
let requests: { url: string; headers?: Record<string, string> }[];

const request: SessionRequest = async (resource, receive) => {
  const range = resource.headers?.Range;
  const asked = range === undefined ? resource.url : `${resource.url} ${range}`;
  const answer = answers.get(asked)?.shift();

  requests.push(resource);

  if (!answer) {
    throw new Error(`No answer for ${asked}`);
  }

  const body = typeof answer.body === 'string' ? encoder.encode(answer.body) : (answer.body ?? new Uint8Array(0));
  const sink = receive({
    url: answer.url ?? resource.url,
    status: answer.status ?? 200,
    size: answer.size === undefined ? body.length : answer.size,
  });
  const piece = answer.piece ?? Math.max(body.length, 1);

  for (let start = 0; start < body.length; start += piece) {
    await sink(body.subarray(start, start + piece));
  }

  if (answer.error) {
    throw answer.error;
  }

  return body.length;
};

/** Gives `answers` to the requests of `asked`, one to each, in order. */
function answer(asked: string, ...given: Answer[]): void {
  answers.set(asked, [...(answers.get(asked) ?? []), ...given]);
}

/** A partial file kept in memory. */
function memoryFile(): PartialFile & { bytes(): Uint8Array } {
  let bytes = Buffer.alloc(0);

  return {
    append(more) {
      bytes = Buffer.concat([bytes, more]);

      return Promise.resolve();
    },
    truncate(length) {
      bytes = bytes.subarray(0, length);

      return Promise.resolve();
    },
    close: () => Promise.resolve(),
    bytes: () => bytes,
  };
}

function fetchWith(fields: Partial<HlsFetch> = {}): HlsFetch {
  return { request, signal: new AbortController().signal, ...fields };
}

/** `text` encrypted with AES-128 in CBC mode, padded as PKCS #7. */
function encrypt(text: string, key: Uint8Array, iv: Uint8Array): Uint8Array {
  const cipher = createCipheriv('aes-128-cbc', key, iv);

  return Buffer.concat([cipher.update(text), cipher.final()]);
}

/** An ID3v2 tag holding `size` bytes after its header, with a footer if `footer`. */
function id3(size: number, footer = false): Uint8Array {
  const header = [0x49, 0x44, 0x33, 4, 0, footer ? 0x10 : 0];
  const syncsafe = [(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f];

  return Uint8Array.from([...header, ...syncsafe, ...Array(size + (footer ? 10 : 0)).fill(0x55)]);
}

function concat(...parts: (Uint8Array | string)[]): Uint8Array {
  return Buffer.concat(parts.map((part) => (typeof part === 'string' ? encoder.encode(part) : part)));
}

/** A playlist of `names`, plain segments at the base. */
function plain(...names: string[]): MediaPlaylist {
  return { segments: names.map((name) => ({ url: `${BASE}/${name}` })), duration: names.length * 6 };
}

beforeEach(() => {
  answers = new Map();
  requests = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe('fetchPlaylist', () => {
  it('reads the playlist at the address its request reached, with the headers of the stream', async () => {
    answer(`${BASE}/index.m3u8`, {
      url: `${BASE}/v2/index.m3u8`,
      body: '#EXTM3U\n#EXTINF:6,\n0.ts\n#EXTINF:4,\n1.ts\n#EXT-X-ENDLIST\n',
    });

    await expect(
      fetchPlaylist(fetchWith({ headers: { Referer: 'https://archive.org/' } }), `${BASE}/index.m3u8`)
    ).resolves.toEqual({ segments: [{ url: `${BASE}/v2/0.ts` }, { url: `${BASE}/v2/1.ts` }], duration: 10 });
    expect(requests).toEqual([{ url: `${BASE}/index.m3u8`, headers: { Referer: 'https://archive.org/' } }]);
  });

  it('refuses a status other than a 2xx', async () => {
    answer(`${BASE}/index.m3u8`, { status: 404, body: 'not found' });

    const error = await fetchPlaylist(fetchWith(), `${BASE}/index.m3u8`).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(StatusError);
    expect(error).toMatchObject({ status: 404 });
  });

  it('refuses a playlist above 16 MiB as too large, told by its size or by its bytes', async () => {
    const big = `#EXTM3U\n${'#'.repeat(16 * 2 ** 20)}`;

    answer(`${BASE}/told.m3u8`, { body: '#EXTM3U', size: 16 * 2 ** 20 + 1 });
    answer(`${BASE}/untold.m3u8`, { body: big, size: null, piece: 2 ** 20 });

    await expect(fetchPlaylist(fetchWith(), `${BASE}/told.m3u8`)).rejects.toMatchObject({ reason: 'too-large' });
    await expect(fetchPlaylist(fetchWith(), `${BASE}/untold.m3u8`)).rejects.toMatchObject({ reason: 'too-large' });
  });

  it('refuses a playlist the host does not download, as reading it does', async () => {
    answer(`${BASE}/master.m3u8`, { body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n' });

    const error = await fetchPlaylist(fetchWith(), `${BASE}/master.m3u8`).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PlaylistError);
    expect(error).toMatchObject({ reason: 'master' });
  });
});

describe('playlistAddresses', () => {
  it('tells the key of an encrypted initialisation segment before it', () => {
    const key = { url: `${BASE}/key`, iv: new Uint8Array(16) };

    expect(
      playlistAddresses({
        map: { url: `${BASE}/init.mp4`, key },
        segments: [{ url: `${BASE}/0.m4s`, key }],
        duration: 6,
      })
    ).toEqual([`${BASE}/key`, `${BASE}/init.mp4`, `${BASE}/key`, `${BASE}/0.m4s`]);
  });

  const playlist: MediaPlaylist = {
    map: { url: `${BASE}/init.mp4` },
    segments: [{ url: `${BASE}/0.m4s`, key: { url: `${BASE}/key`, iv: new Uint8Array(16) } }, { url: `${BASE}/1.m4s` }],
    duration: 12,
  };

  it('tells every address the playlist has the host request, its keys included', () => {
    expect(playlistAddresses(playlist)).toEqual([`${BASE}/init.mp4`, `${BASE}/key`, `${BASE}/0.m4s`, `${BASE}/1.m4s`]);
  });

  it('tells those left once some segments are done', () => {
    expect(playlistAddresses(playlist, 1)).toEqual([`${BASE}/1.m4s`]);
  });
});

describe('fetchSegments', () => {
  it('fetches the initialisation segment, then the segments one after another, into the file', async () => {
    const file = memoryFile();
    const playlist: MediaPlaylist = { map: { url: `${BASE}/init.mp4` }, ...plain('0.m4s', '1.m4s') };

    answer(`${BASE}/init.mp4`, { body: 'init|' });
    answer(`${BASE}/0.m4s`, { body: 'zero|' });
    answer(`${BASE}/1.m4s`, { body: 'one' });

    await fetchSegments(fetchWith({ headers: { Referer: 'https://archive.org/' } }), playlist, file, () => undefined);

    expect(Buffer.from(file.bytes()).toString()).toBe('init|zero|one');
    expect(requests).toEqual(
      ['init.mp4', '0.m4s', '1.m4s'].map((name) => ({
        url: `${BASE}/${name}`,
        headers: { Referer: 'https://archive.org/' },
      }))
    );
  });

  it('tells how many segments are done and the bytes the file holds, after every piece', async () => {
    const progress: [number, number][] = [];

    answer(`${BASE}/0.ts`, { body: 'abcd', piece: 2 });
    answer(`${BASE}/1.ts`, { body: 'ef' });

    await fetchSegments(fetchWith(), plain('0.ts', '1.ts'), memoryFile(), (done, bytes) =>
      progress.push([done, bytes])
    );

    expect(progress).toEqual([
      [0, 2],
      [0, 4],
      [1, 4],
      [1, 6],
      [2, 6],
    ]);
  });

  it('asks for a byte range, in place of any Range of the stream, and takes only a 206 of exactly its bytes', async () => {
    const file = memoryFile();
    const playlist: MediaPlaylist = {
      map: { url: `${BASE}/main.mp4`, range: { offset: 0, length: 4 } },
      segments: [{ url: `${BASE}/main.mp4`, range: { offset: 4, length: 3 } }],
      duration: 6,
    };

    answer(`${BASE}/main.mp4 bytes=0-3`, { status: 206, body: 'init' });
    answer(`${BASE}/main.mp4 bytes=4-6`, { status: 206, body: 'seg' });

    await fetchSegments(fetchWith({ headers: { range: 'bytes=0-', Referer: 'r' } }), playlist, file, () => undefined);

    expect(Buffer.from(file.bytes()).toString()).toBe('initseg');
    expect(requests.map((made) => made.headers)).toEqual([
      { Referer: 'r', Range: 'bytes=0-3' },
      { Referer: 'r', Range: 'bytes=4-6' },
    ]);
  });

  it('refuses a byte range answered with the whole resource, and tries it no more', async () => {
    const playlist: MediaPlaylist = {
      segments: [{ url: `${BASE}/main.ts`, range: { offset: 0, length: 3 } }],
      duration: 6,
    };

    answer(`${BASE}/main.ts bytes=0-2`, { status: 200, body: 'the whole file' });

    const error = await fetchSegments(fetchWith(), playlist, memoryFile(), () => undefined).catch(
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(StatusError);
    expect(error).toMatchObject({ status: 200, message: expect.stringMatching(/rather than 206/) });
    expect(requests).toHaveLength(1);
  });

  it('decrypts segments encrypted with AES-128, requesting a key once for every segment that shares it', async () => {
    const file = memoryFile();
    const key = Uint8Array.from(Array.from({ length: 16 }, (_, index) => index));
    const ivs = [new Uint8Array(16).fill(1), new Uint8Array(16).fill(2)];
    const playlist: MediaPlaylist = {
      segments: ivs.map((iv, index) => ({ url: `${BASE}/${index}.ts`, key: { url: `${BASE}/key`, iv } })),
      duration: 12,
    };

    answer(`${BASE}/key`, { body: key });
    answer(`${BASE}/0.ts`, { body: encrypt('the first segment|', key, ivs[0]), piece: 5 });
    answer(`${BASE}/1.ts`, { body: encrypt('the second', key, ivs[1]) });

    await fetchSegments(fetchWith(), playlist, file, () => undefined);

    expect(Buffer.from(file.bytes()).toString()).toBe('the first segment|the second');
    expect(requests.map((made) => made.url)).toEqual([`${BASE}/key`, `${BASE}/0.ts`, `${BASE}/1.ts`]);
  });

  it.each([
    ['15 bytes', new Uint8Array(15)],
    ['17 bytes', new Uint8Array(17)],
  ])('refuses a key of %s as invalid', async (_, body) => {
    answer(`${BASE}/key`, { body });

    await expect(
      fetchSegments(
        fetchWith(),
        { segments: [{ url: `${BASE}/0.ts`, key: { url: `${BASE}/key`, iv: new Uint8Array(16) } }], duration: 6 },
        memoryFile(),
        () => undefined
      )
    ).rejects.toMatchObject({ reason: 'invalid', message: expect.stringMatching(/is not an AES-128 key/) });
  });

  it('decrypts an initialisation segment encrypted with AES-128, with the key its segments share', async () => {
    const file = memoryFile();
    const key = new Uint8Array(16).fill(6);
    const iv = new Uint8Array(16).fill(8);

    answer(`${BASE}/key`, { body: key });
    answer(`${BASE}/init.mp4`, { body: encrypt('init|', key, iv) });
    answer(`${BASE}/0.m4s`, { body: encrypt('zero', key, iv) });

    await fetchSegments(
      fetchWith(),
      {
        map: { url: `${BASE}/init.mp4`, key: { url: `${BASE}/key`, iv } },
        segments: [{ url: `${BASE}/0.m4s`, key: { url: `${BASE}/key`, iv } }],
        duration: 6,
      },
      file,
      () => undefined
    );

    expect(Buffer.from(file.bytes()).toString()).toBe('init|zero');
    expect(requests.map((made) => made.url)).toEqual([`${BASE}/key`, `${BASE}/init.mp4`, `${BASE}/0.m4s`]);
  });

  it('decrypts the byte range of an encrypted initialisation segment', async () => {
    const file = memoryFile();
    const key = new Uint8Array(16).fill(6);
    const iv = new Uint8Array(16).fill(5);
    const init = encrypt('init', key, iv);

    answer(`${BASE}/key`, { body: key });
    answer(`${BASE}/main.mp4 bytes=0-${init.length - 1}`, { status: 206, body: init });
    answer(`${BASE}/main.mp4 bytes=${init.length}-${init.length + 3}`, { status: 206, body: 'zero' });

    await fetchSegments(
      fetchWith(),
      {
        map: { url: `${BASE}/main.mp4`, range: { offset: 0, length: init.length }, key: { url: `${BASE}/key`, iv } },
        segments: [{ url: `${BASE}/main.mp4`, range: { offset: init.length, length: 4 } }],
        duration: 6,
      },
      file,
      () => undefined
    );

    expect(Buffer.from(file.bytes()).toString()).toBe('initzero');
  });

  it('refuses a segment its key does not decrypt as invalid', async () => {
    const iv = new Uint8Array(16);

    answer(`${BASE}/key`, { body: new Uint8Array(16).fill(7) });
    answer(`${BASE}/0.ts`, { body: encrypt('a segment', new Uint8Array(16).fill(9), iv) });

    await expect(
      fetchSegments(
        fetchWith(),
        { segments: [{ url: `${BASE}/0.ts`, key: { url: `${BASE}/key`, iv } }], duration: 6 },
        memoryFile(),
        () => undefined
      )
    ).rejects.toMatchObject({ reason: 'invalid', message: expect.stringMatching(/cannot be decrypted/) });
  });

  it('cuts the ID3v2 tags a segment starts with, however its bytes come, and keeps those within it', async () => {
    const file = memoryFile();

    answer(`${BASE}/0.aac`, { body: concat(id3(63), id3(5, true), 'audio|', id3(3)), piece: 1 });
    answer(`${BASE}/1.aac`, { body: concat(id3(63), 'more') });
    answer(`${BASE}/2.ts`, { body: 'G-plain' });
    answer(`${BASE}/3.aac`, { body: 'ID' });

    await fetchSegments(fetchWith(), plain('0.aac', '1.aac', '2.ts', '3.aac'), file, () => undefined);

    expect(Buffer.from(file.bytes())).toEqual(Buffer.from(concat('audio|', id3(3), 'more', 'G-plain', 'ID')));
  });

  it('decrypts a segment of packed audio before it cuts its tags', async () => {
    const file = memoryFile();
    const key = new Uint8Array(16).fill(3);
    const iv = new Uint8Array(16).fill(4);
    const cipher = createCipheriv('aes-128-cbc', key, iv);

    answer(`${BASE}/key`, { body: key });
    answer(`${BASE}/0.aac`, { body: Buffer.concat([cipher.update(concat(id3(20), 'audio')), cipher.final()]) });

    await fetchSegments(
      fetchWith(),
      { segments: [{ url: `${BASE}/0.aac`, key: { url: `${BASE}/key`, iv } }], duration: 6 },
      file,
      () => undefined
    );

    expect(Buffer.from(file.bytes()).toString()).toBe('audio');
  });

  it('tries a segment that fails on the way or whose site is busy twice more, after 1 and 3 seconds, cutting what it wrote', async () => {
    vi.useFakeTimers();

    const file = memoryFile();
    const broken = createHostError({ code: 'network', message: 'A download failed: the response broke off' });

    answer(`${BASE}/0.ts`, { body: 'zero|' });
    answer(`${BASE}/1.ts`, { body: 'half', error: broken }, { status: 503 }, { body: 'one|' });
    answer(`${BASE}/2.ts`, { status: 429 }, { body: 'two' });

    const fetching = fetchSegments(fetchWith(), plain('0.ts', '1.ts', '2.ts'), file, () => undefined);

    await vi.advanceTimersByTimeAsync(999);
    expect(requests).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toHaveLength(3);

    await vi.advanceTimersByTimeAsync(2999);
    expect(requests).toHaveLength(3);

    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(1000);
    await fetching;

    expect(Buffer.from(file.bytes()).toString()).toBe('zero|one|two');
    expect(requests.map((made) => made.url)).toEqual([
      `${BASE}/0.ts`,
      `${BASE}/1.ts`,
      `${BASE}/1.ts`,
      `${BASE}/1.ts`,
      `${BASE}/2.ts`,
      `${BASE}/2.ts`,
    ]);
  });

  it('tries a key again as it tries a segment', async () => {
    vi.useFakeTimers();

    const key = new Uint8Array(16).fill(5);
    const iv = new Uint8Array(16);

    answer(
      `${BASE}/key`,
      { body: key.subarray(0, 8), error: createHostError({ code: 'network', message: 'cut' }) },
      { body: key }
    );
    answer(`${BASE}/0.ts`, { body: encrypt('plain', key, iv) });

    const file = memoryFile();
    const fetching = fetchSegments(
      fetchWith(),
      { segments: [{ url: `${BASE}/0.ts`, key: { url: `${BASE}/key`, iv } }], duration: 6 },
      file,
      () => undefined
    );

    await vi.advanceTimersByTimeAsync(1000);
    await fetching;

    expect(Buffer.from(file.bytes()).toString()).toBe('plain');
  });

  it('gives up on a segment after its third try, with its last failure', async () => {
    vi.useFakeTimers();

    answer(`${BASE}/0.ts`, { status: 500 }, { status: 502 }, { status: 503 });

    const fetching = fetchSegments(fetchWith(), plain('0.ts'), memoryFile(), () => undefined).catch(
      (caught: unknown) => caught
    );

    await vi.advanceTimersByTimeAsync(4000);

    expect(await fetching).toMatchObject({ status: 503 });
    expect(requests).toHaveLength(3);
  });

  it.each([
    ['a status the site will answer again', { status: 404 }],
    ['a request refused as outside the sites', { error: createHostError({ code: 'forbidden', message: 'out' }) }],
  ])('tries no more a segment that fails with %s', async (_, failure: Answer) => {
    answer(`${BASE}/0.ts`, failure);

    await expect(fetchSegments(fetchWith(), plain('0.ts'), memoryFile(), () => undefined)).rejects.toBeDefined();
    expect(requests).toHaveLength(1);
  });

  it('stops while it waits to try again, once its signal is aborted, with its reason', async () => {
    vi.useFakeTimers();

    const controller = new AbortController();

    answer(`${BASE}/0.ts`, { status: 503 }, { body: 'zero' });

    const fetching = fetchSegments(
      fetchWith({ signal: controller.signal }),
      plain('0.ts'),
      memoryFile(),
      () => undefined
    ).catch((caught: unknown) => caught);

    await vi.advanceTimersByTimeAsync(500);
    controller.abort('cancelled');

    expect(await fetching).toBe('cancelled');

    await vi.advanceTimersByTimeAsync(5000);

    expect(requests).toHaveLength(1);
  });
});
