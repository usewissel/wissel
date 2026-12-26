import { createDecipheriv } from 'node:crypto';
import { createHostError, isHostError } from '@wissel/sdk';

import type { StreamHead, StreamSink } from './downloads';
import type { PartialFile } from './files';
import { parsePlaylist, PlaylistError } from './playlist';
import type { ByteRange, MediaPlaylist, PlaylistResource } from './playlist';
import { StatusError } from './status';

/** The most bytes a playlist the host reads may hold, as the body of a response to `ctx.http`. */
const MAX_PLAYLIST_BYTES = 16 * 2 ** 20;

/** The bytes of an AES-128 key. */
const KEY_BYTES = 16;

/** How long to wait before each try of a resource after the first, in milliseconds: two tries more. */
const RETRY_DELAYS = [1000, 3000];

/** The bytes of an ID3v2 tag's header, and of its footer, if it has one. */
const ID3_HEADER = 10;

const EMPTY = new Uint8Array(0);

/**
 * A request in the plugin's session, as the queue makes one for a stream of a download: of `resource`, with its
 * headers; its body goes to the sink `receive` gives for the response's head. Resolves with the bytes the body held.
 */
export type SessionRequest = (
  resource: { url: string; headers?: Record<string, string> },
  receive: (head: StreamHead) => StreamSink
) => Promise<number>;

/** Takes the next bytes of what is fetched, and resolves once they are written. */
type Writer = (bytes: Uint8Array) => Promise<void>;

/** What fetching an HLS stream is made with. */
export interface HlsFetch {
  /** Requests in the plugin's session. */
  request: SessionRequest;
  /** The headers of the stream, sent with every request of it. */
  headers?: Record<string, string>;
  /** Stops the fetching once aborted, waits between tries included. */
  signal: AbortSignal;
}

/**
 * Requests the media playlist at `url` and reads it (`parsePlaylist`), resolving its relative addresses against the
 * address its request reached. Rejects with a `PlaylistError` as `parsePlaylist` does, or of the reason `too-large`
 * for a playlist above 16 MiB, told by its `content-length` or by its bytes as they come; with a `StatusError` for a
 * status other than a `2xx`; and as the request does otherwise.
 */
export async function fetchPlaylist({ request, headers }: HlsFetch, url: string): Promise<MediaPlaylist> {
  const pieces: Uint8Array[] = [];
  let size = 0;
  let reached = url;

  function tooLarge(): PlaylistError {
    return new PlaylistError('too-large', `${url} holds more than the 16 MiB a playlist may hold`);
  }

  await request({ url, ...(headers && { headers }) }, (head) => {
    acceptStatus(head, undefined);
    reached = head.url;

    if (head.size !== null && head.size > MAX_PLAYLIST_BYTES) {
      throw tooLarge();
    }

    return (bytes) => {
      size += bytes.length;

      if (size > MAX_PLAYLIST_BYTES) {
        throw tooLarge();
      }

      pieces.push(bytes);

      return Promise.resolve();
    };
  });

  return parsePlaylist(new TextDecoder().decode(Buffer.concat(pieces)), reached);
}

/**
 * The addresses `playlist` has the host request, once `done` of its segments are fetched: its initialisation segment,
 * while no segment is, then every segment left, each after its key, if it has one.
 */
export function playlistAddresses(playlist: MediaPlaylist, done = 0): string[] {
  const left = [...(playlist.map && done === 0 ? [playlist.map] : []), ...playlist.segments.slice(done)];

  return left.flatMap((resource) => (resource.key ? [resource.key.url, resource.url] : [resource.url]));
}

/**
 * Fetches the initialisation segment of `playlist`, if it has one, then its segments, one at a time and in order, into
 * `file`, one after another: each encrypted with AES-128 decrypted with its key, which is requested once for all that
 * share it, and a segment that starts with ID3v2 tags, as packed audio does, without them. A part
 * of a resource is requested with `Range`, and only a `206` of exactly its bytes is taken. A resource that fails on
 * the way, or whose site answers with a `5xx` or a `429`, is tried twice more, after 1 and after 3 seconds, its bytes
 * cut from `file` first. After every piece written it calls `progress` with how many segments are done and the bytes
 * `file` holds. Rejects with the last failure of a resource; with a `StatusError` for a status it does not take; with a
 * `PlaylistError` of the reason `invalid` for a key that is not 16 bytes or a segment its key does not decrypt; and
 * with the reason of `signal` once it is aborted.
 */
export async function fetchSegments(
  fetch: HlsFetch,
  playlist: MediaPlaylist,
  file: PartialFile,
  progress: (done: number, bytes: number) => void
): Promise<void> {
  const keys = new Map<string, Uint8Array>();
  let written = 0;
  let done = 0;

  /**
   * Runs `fetchInto`, which hands the bytes it fetches to the writer it is given, writing them at the end of `file`,
   * and again as `withRetries` does, cutting from `file` first what the try before wrote.
   */
  async function fetchWritten(fetchInto: (write: Writer) => Promise<void>): Promise<void> {
    const before = written;

    await withRetries(
      fetch.signal,
      () =>
        fetchInto(async (bytes) => {
          if (bytes.length > 0) {
            await file.append(bytes);
            written += bytes.length;
            progress(done, written);
          }
        }),
      async () => {
        await file.truncate(before);
        written = before;
      }
    );
  }

  if (playlist.map) {
    const map = playlist.map;
    const key = map.key && (await keyOf(fetch, map.key.url, keys));

    await fetchWritten((write) => fetchMedia(fetch, map, key, write));
  }

  for (const segment of playlist.segments) {
    const key = segment.key && (await keyOf(fetch, segment.key.url, keys));

    await fetchWritten((write) => fetchMedia(fetch, segment, key, write));
    done += 1;
    progress(done, written);
  }
}

/**
 * Requests `resource`, a segment or an initialisation segment, and hands its bytes to `write`: decrypted with `key`,
 * the key of its `key`, if it is encrypted, and without the ID3v2 tags it starts with, if it does.
 */
async function fetchMedia(
  fetch: HlsFetch,
  resource: PlaylistResource,
  key: Uint8Array | undefined,
  write: Writer
): Promise<void> {
  const decipher = resource.key && key ? createDecipheriv('aes-128-cbc', key, resource.key.iv) : undefined;
  const tags = id3Cutter();

  await fetchResource(fetch, resource, (bytes) => write(tags.push(decipher ? decipher.update(bytes) : bytes)));

  if (decipher) {
    let last: Uint8Array;

    try {
      last = decipher.final();
    } catch {
      throw new PlaylistError('invalid', `${resource.url} cannot be decrypted with its key`);
    }

    await write(tags.push(last));
  }

  await write(tags.end());
}

/**
 * Requests `resource`, the part of it its range names, if it names one, and hands its bytes to `write` as they come.
 * Takes a `206` of exactly the range's bytes for a range, and any `2xx` otherwise.
 */
async function fetchResource({ request, headers }: HlsFetch, resource: PlaylistResource, write: Writer): Promise<void> {
  const { url, range } = resource;
  const sent = rangeHeaders(headers, range);
  const received = await request({ url, ...(sent && { headers: sent }) }, (head) => {
    acceptStatus(head, range);

    return write;
  });

  if (range && received !== range.length) {
    throw createHostError({
      code: 'network',
      message: `A download failed: ${url} answered with ${received} bytes of the ${range.length} asked`,
    });
  }
}

/** The key at `url`, from `keys`, or requested and kept there: exactly 16 bytes, tried again as a segment is. */
async function keyOf(fetch: HlsFetch, url: string, keys: Map<string, Uint8Array>): Promise<Uint8Array> {
  const kept = keys.get(url);

  if (kept) {
    return kept;
  }

  let pieces: Uint8Array[] = [];
  let size = 0;

  await withRetries(
    fetch.signal,
    async () => {
      await fetch.request({ url, ...(fetch.headers && { headers: fetch.headers }) }, (head) => {
        acceptStatus(head, undefined);

        return (bytes) => {
          size += bytes.length;

          if (size > KEY_BYTES) {
            throw notAKey(url);
          }

          pieces.push(bytes);

          return Promise.resolve();
        };
      });
    },
    () => {
      pieces = [];
      size = 0;

      return Promise.resolve();
    }
  );

  if (size !== KEY_BYTES) {
    throw notAKey(url);
  }

  const key = Uint8Array.from(Buffer.concat(pieces));

  keys.set(url, key);

  return key;
}

function notAKey(url: string): PlaylistError {
  return new PlaylistError('invalid', `${url} is not an AES-128 key, which holds 16 bytes`);
}

/** Refuses a response of a status the download does not take: a `206` for a range, any `2xx` otherwise. */
function acceptStatus({ status, url }: StreamHead, range: ByteRange | undefined): void {
  if (!range && (status < 200 || status >= 300)) {
    throw new StatusError(status, url);
  }

  if (range && status !== 206) {
    throw new StatusError(
      status,
      url,
      status >= 200 && status < 300
        ? `${url} answered with the status ${status}, rather than 206 with the byte range asked`
        : `${url} answered with the status ${status}`
    );
  }
}

/** `headers` with a `Range` that asks for `range`, if there is one, in place of any `Range` among them. */
function rangeHeaders(
  headers: Record<string, string> | undefined,
  range: ByteRange | undefined
): Record<string, string> | undefined {
  if (!range) {
    return headers;
  }

  const kept = Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() !== 'range');

  return { ...Object.fromEntries(kept), Range: `bytes=${range.offset}-${range.offset + range.length - 1}` };
}

/**
 * Runs `attempt`, and again, after 1 and then 3 seconds, while it fails on the way or its site answers with a `5xx` or
 * a `429`, calling `undo` before each try after the first. Rejects with the last failure, and with the reason of
 * `signal` once it is aborted.
 */
async function withRetries(signal: AbortSignal, attempt: () => Promise<void>, undo: () => Promise<void>) {
  for (let tried = 0; ; tried++) {
    try {
      await attempt();

      return;
    } catch (error) {
      if (signal.aborted) {
        throw signal.reason;
      }

      if (tried === RETRY_DELAYS.length || !retryable(error)) {
        throw error;
      }
    }

    await undo();
    await wait(RETRY_DELAYS[tried], signal);
  }
}

/** Whether a request that failed with `error` is worth another try: it failed on the way, or its site was busy. */
function retryable(error: unknown): boolean {
  if (error instanceof StatusError) {
    return error.status >= 500 || error.status === 429;
  }

  return isHostError(error) && error.code === 'network';
}

/** Resolves after `ms`, or rejects with the reason of `signal` once it is aborted. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }

    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    function onAbort(): void {
      clearTimeout(timer);
      reject(signal.reason);
    }

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Cuts the ID3v2 tags a segment starts with, as each segment of packed audio does, and lets everything after them
 * through, piece by piece: `push` takes the next piece and gives what of it goes on, `end` what is left once the
 * segment is over. A segment that does not start with a tag goes through whole.
 */
function id3Cutter(): { push(bytes: Uint8Array): Uint8Array; end(): Uint8Array } {
  let held: Uint8Array = EMPTY;
  let skipping = 0;
  let passing = false;

  return {
    push(bytes) {
      if (passing) {
        return bytes;
      }

      let rest = bytes;

      for (;;) {
        const skipped = Math.min(skipping, rest.length);

        skipping -= skipped;
        rest = rest.subarray(skipped);

        if (skipping > 0) {
          return EMPTY;
        }

        held = held.length === 0 ? rest : Buffer.concat([held, rest]);

        if (held.length < ID3_HEADER && startsAsId3(held)) {
          return EMPTY;
        }

        if (!startsAsId3(held)) {
          passing = true;

          const through = held;

          held = EMPTY;

          return through;
        }

        skipping = id3Length(held);
        rest = held;
        held = EMPTY;
      }
    },
    end() {
      const left = held;

      held = EMPTY;

      return left;
    },
  };
}

/** Whether `bytes` start as an ID3v2 tag does, `ID3`, as far as they go. */
function startsAsId3(bytes: Uint8Array): boolean {
  return [0x49, 0x44, 0x33].every((byte, index) => index >= bytes.length || bytes[index] === byte);
}

/** The bytes of the ID3v2 tag `bytes` start with, its header and footer included, by the size its header tells. */
function id3Length(bytes: Uint8Array): number {
  const size = (bytes[6] << 21) | (bytes[7] << 14) | (bytes[8] << 7) | bytes[9];
  const footer = bytes[5] & 0x10 ? ID3_HEADER : 0;

  return ID3_HEADER + size + footer;
}
