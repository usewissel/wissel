import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ClientRequest } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { streamRequest } from './stream';
import type { StreamHead, StreamSink } from './stream';

/** A request in a plugin's session, played by the test, whose response's body is a stream the test writes. */
class FakeRequest extends EventEmitter {
  readonly headers: Record<string, string> = {};
  ended = false;
  aborted = false;

  setHeader(name: string, value: string): void {
    this.headers[name] = value;
  }

  end(): void {
    this.ended = true;
  }

  abort(): void {
    this.aborted = true;
  }

  /** Answers with `status` and `headers`, and gives the body for the test to write. */
  respond(status: number, headers: Record<string, string> = {}): PassThrough {
    const body = Object.assign(new PassThrough(), { statusCode: status, headers });

    this.emit('response', body);

    return body;
  }
}

const URL_OF_FILM = 'https://archive.org/film.mp4';

let requests: FakeRequest[];
let controller: AbortController;

beforeEach(() => {
  requests = [];
  controller = new AbortController();
});

afterEach(() => {
  vi.useRealTimers();
});

function download(receive: (head: StreamHead) => StreamSink, url = URL_OF_FILM): Promise<number> {
  return streamRequest(
    { url, headers: { Referer: 'https://archive.org/' } },
    {
      open() {
        const fake = new FakeRequest();

        requests.push(fake);

        return fake as unknown as ClientRequest;
      },
      gate: { watch: () => ({ outcome: () => undefined, stop: () => undefined }) },
      sites: () => ['archive.org'],
      signal: controller.signal,
      call: 'A download',
    },
    receive
  );
}

/** A sink that keeps every piece it takes, as text, in `pieces`, and takes each at once. */
function collecting(pieces: string[] = []): StreamSink {
  return (bytes) => {
    pieces.push(Buffer.from(bytes).toString());

    return Promise.resolve();
  };
}

/** Lets the streams of the test pass on what was written to them. */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe('streamRequest', () => {
  it('hands the head with the size its content-length tells, then the body piece by piece', async () => {
    const heads: StreamHead[] = [];
    const pieces: string[] = [];
    const downloaded = download((head) => {
      heads.push(head);

      return collecting(pieces);
    });
    const [request] = requests;

    expect(request.headers).toEqual({ Referer: 'https://archive.org/' });
    expect(request.ended).toBe(true);

    const body = request.respond(200, { 'Content-Length': '6', 'Content-Type': 'video/mp4' });

    body.write('abc');
    body.end('def');

    await expect(downloaded).resolves.toBe(6);
    expect(heads).toEqual([
      {
        url: URL_OF_FILM,
        status: 200,
        headers: { 'content-length': '6', 'content-type': 'video/mp4' },
        size: 6,
      },
    ]);
    expect(pieces).toEqual(['abc', 'def']);
  });

  it.each([
    ['an encoded body', { 'content-encoding': 'gzip', 'content-length': '3' }],
    ['a body with no content-length', {}],
  ])('tells no size for %s, and takes it whole', async (_case, headers) => {
    const sizes: (number | null)[] = [];
    const downloaded = download((head) => {
      sizes.push(head.size);

      return collecting();
    });

    requests[0].respond(200, headers).end('decoded body');

    await expect(downloaded).resolves.toBe(12);
    expect(sizes).toEqual([null]);
  });

  it('refuses a body that ends short of its content-length as network', async () => {
    const downloaded = download(() => collecting());

    requests[0].respond(200, { 'content-length': '10' }).end('abcd');

    await expect(downloaded).rejects.toMatchObject({
      name: 'HostError',
      code: 'network',
      message: `A download failed: the body of ${URL_OF_FILM} ended after 4 of the 10 bytes its content-length tells`,
    });
  });

  it('stops the request with what receive throws, and hands nothing to a sink', async () => {
    const refusal = new Error('The site answered 404');
    const downloaded = download(() => {
      throw refusal;
    });

    requests[0].respond(404).end('not found');

    await expect(downloaded).rejects.toBe(refusal);
    expect(requests[0].aborted).toBe(true);
  });

  it('stops the request with what the sink rejects with', async () => {
    const full = new Error('ENOSPC: no space left on device');
    const downloaded = download(() => () => Promise.reject(full));

    requests[0].respond(200).write('abc');

    await expect(downloaded).rejects.toBe(full);
    expect(requests[0].aborted).toBe(true);
  });

  it('hands the next piece only once the sink has taken the last, and resolves once it has taken them all', async () => {
    const pieces: string[] = [];
    const taken: (() => void)[] = [];
    const downloaded = download(() => (bytes) => {
      pieces.push(Buffer.from(bytes).toString());

      return new Promise((resolve) => taken.push(resolve));
    });
    const body = requests[0].respond(200, { 'content-length': '6' });
    let resolved = false;

    void downloaded.then(() => {
      resolved = true;
    });
    body.write('abc');
    body.end('def');
    await flush();

    expect(pieces).toEqual(['abc']);

    taken[0]();
    await flush();

    expect(pieces).toEqual(['abc', 'def']);
    expect(resolved).toBe(false);

    taken[1]();

    await expect(downloaded).resolves.toBe(6);
  });

  it('counts no time towards the 30 seconds while the sink takes a piece, and counts again once it has', async () => {
    vi.useFakeTimers();

    let take = () => undefined as void;
    const downloaded = download(() => () => new Promise((resolve) => (take = resolve)));
    const failure = downloaded.catch((error: unknown) => error);

    requests[0].respond(200).write('abc');
    await vi.advanceTimersByTimeAsync(60_000);

    expect(requests[0].aborted).toBe(false);

    take();
    await vi.advanceTimersByTimeAsync(29_000);

    expect(requests[0].aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1_000);

    await expect(failure).resolves.toMatchObject({
      code: 'network',
      message: `A download failed: no data came from ${URL_OF_FILM} for 30 seconds`,
    });
    expect(requests[0].aborted).toBe(true);
  });

  it('stops the request once the signal is aborted, and hands the sink nothing after', async () => {
    const pieces: string[] = [];
    const downloaded = download(() => collecting(pieces));
    const failure = downloaded.catch((error: unknown) => error);
    const body = requests[0].respond(200);

    body.write('abc');
    await flush();
    controller.abort();
    body.write('def');
    await flush();

    await expect(failure).resolves.toMatchObject({ name: 'AbortError' });
    expect(requests[0].aborted).toBe(true);
    expect(pieces).toEqual(['abc']);
  });

  it('refuses a stream outside the sites as forbidden, before any request', async () => {
    await expect(download(() => collecting(), 'https://example.com/film.mp4')).rejects.toMatchObject({
      name: 'HostError',
      code: 'forbidden',
      message: 'A download was refused: https://example.com/film.mp4 is not on a site the plugin declares',
    });
    expect(requests).toEqual([]);
  });
});
