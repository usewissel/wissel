import { EventEmitter } from 'node:events';
import type { HttpRequest } from '@wissel/sdk';
import { MAX_HTTP_BODY_BYTES } from '@wissel/sdk/schemas';
import type { ClientRequest, ClientRequestConstructorOptions } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GateOutcome } from './gate';
import { makeRequest } from './http';
import type { HttpRequestContext, HttpResponse } from './http';

/** A request in a plugin's session, played by the test. */
class FakeRequest extends EventEmitter {
  readonly headers: Record<string, string> = {};
  readonly written: (string | Buffer)[] = [];
  ended = false;
  aborted = false;
  followed = 0;

  setHeader(name: string, value: string): void {
    this.headers[name] = value;
  }

  write(chunk: string | Buffer): void {
    this.written.push(chunk);
  }

  end(): void {
    this.ended = true;
  }

  abort(): void {
    this.aborted = true;
  }

  followRedirect(): void {
    this.followed += 1;
  }

  /** Answers with `status` and `headers`, then sends `chunks` and ends, unless told to stay open. */
  respond(status: number, headers: Record<string, string | string[]>, chunks: (string | Buffer)[] = [], end = true) {
    const response = Object.assign(new EventEmitter(), { statusCode: status, headers });

    this.emit('response', response);

    for (const chunk of chunks) {
      response.emit('data', typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }

    if (end) {
      response.emit('end');
    }

    return response;
  }
}

const SITES = ['archive.org', '*.archive.org', 'localhost'];

const HTTP_REQUEST: Pick<HttpRequestContext, 'call' | 'limit'> = {
  call: 'ctx.http.request',
  limit: { bytes: MAX_HTTP_BODY_BYTES, reason: 'the most ctx.http hands to a plugin; a file this large is a download' },
};

let requests: FakeRequest[];
let options: ClientRequestConstructorOptions[];
let outcomes: Map<string, GateOutcome>;
let watched: string[];
let stopped: string[];
let controller: AbortController;

beforeEach(() => {
  vi.useFakeTimers();
  requests = [];
  options = [];
  outcomes = new Map();
  watched = [];
  stopped = [];
  controller = new AbortController();
});

afterEach(() => {
  vi.useRealTimers();
});

function send(
  request: HttpRequest,
  sites: readonly string[] = SITES,
  purpose: Pick<HttpRequestContext, 'call' | 'limit'> = HTTP_REQUEST
): Promise<HttpResponse> {
  return makeRequest(request, {
    ...purpose,
    open(opened) {
      const fake = new FakeRequest();

      options.push(opened);
      requests.push(fake);

      return fake as unknown as ClientRequest;
    },
    gate: {
      watch(hostname, port) {
        const key = `${hostname}:${port}`;

        watched.push(key);

        return { outcome: () => outcomes.get(key), stop: () => stopped.push(key) };
      },
    },
    sites: () => sites,
    signal: controller.signal,
  });
}

describe('makeRequest', () => {
  it('makes the request with its method, headers and body, in the session, with redirects by hand', async () => {
    const response = send({
      url: 'https://archive.org/advancedsearch.php',
      method: 'POST',
      headers: { 'Referer': 'https://archive.org/', 'Content-Type': 'text/plain' },
      body: 'q=film',
    });
    const [request] = requests;

    expect(options).toEqual([
      {
        url: 'https://archive.org/advancedsearch.php',
        method: 'POST',
        useSessionCookies: true,
        redirect: 'manual',
        referrerPolicy: 'unsafe-url',
      },
    ]);
    expect(request.headers).toEqual({ 'Referer': 'https://archive.org/', 'Content-Type': 'text/plain' });
    expect(request.written).toEqual(['q=film']);
    expect(request.ended).toBe(true);

    request.respond(200, { 'content-type': 'application/json' }, ['{"a":', '1}']);

    expect(await response).toEqual({
      url: 'https://archive.org/advancedsearch.php',
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: new TextEncoder().encode('{"a":1}'),
    });
  });

  it('sends a body of bytes as the bytes it is a view of', () => {
    const bytes = new Uint8Array([0, 1, 2, 3, 4]).subarray(1, 4);

    void send({ url: 'https://archive.org/upload', method: 'PUT', body: bytes });

    expect(requests[0].written).toEqual([Buffer.from([1, 2, 3])]);
  });

  it('hands over the body in bytes of their own, however the session cut them', async () => {
    const response = send({ url: 'https://archive.org/' });

    requests[0].respond(200, {}, [Buffer.from('abcdef').subarray(2, 4), 'ef']);

    const { body } = await response;

    expect(body).toEqual(new TextEncoder().encode('cdef'));
    expect(body.byteOffset).toBe(0);
    expect(body.buffer.byteLength).toBe(4);
  });

  it('gives the headers with lower-case names, a repeated one joined, and no Set-Cookie', async () => {
    const response = send({ url: 'https://archive.org/' });

    requests[0].respond(200, {
      'Content-Type': 'text/html',
      'link': ['</a>; rel=preload', '</b>; rel=preload'],
      'set-cookie': ['session=1; Path=/', 'theme=dark'],
      'Set-Cookie': 'other=1',
    });

    expect((await response).headers).toEqual({
      'content-type': 'text/html',
      'link': '</a>; rel=preload, </b>; rel=preload',
    });
  });

  it('refuses an address outside the sites as forbidden, before making any request', async () => {
    await expect(send({ url: 'https://example.com/' })).rejects.toMatchObject({
      name: 'HostError',
      code: 'forbidden',
      message: 'ctx.http.request was refused: https://example.com/ is not on a site the plugin declares',
    });
    await expect(send({ url: 'http://127.0.0.1/' }, ['*'])).rejects.toMatchObject({ code: 'forbidden' });
    expect(requests).toEqual([]);
  });

  it('follows a redirect to a site the plugin declares, and tells the address it finally reached', async () => {
    const response = send({ url: 'https://archive.org/details/film' });
    const [request] = requests;

    request.emit('redirect', 302, 'GET', 'https://ia800.us.archive.org/film.mp4', {});

    expect(request.followed).toBe(1);

    request.respond(200, {});

    expect(await response).toMatchObject({ url: 'https://ia800.us.archive.org/film.mp4', status: 200 });
  });

  it.each(['https://example.com/film.mp4', 'ftp://archive.org/film.mp4', 'file:///etc/passwd'])(
    'refuses a redirect to %j as forbidden, and stops the request',
    async (target) => {
      const response = send({ url: 'https://archive.org/details/film' });
      const [request] = requests;

      request.emit('redirect', 302, 'GET', target, {});

      await expect(response).rejects.toMatchObject({
        name: 'HostError',
        code: 'forbidden',
        message: `ctx.http.request was refused: https://archive.org/details/film redirects to ${target}, which is not on a site the plugin declares`,
      });
      expect(request.followed).toBe(0);
      expect(request.aborted).toBe(true);
    }
  );

  describe('the size of the body', () => {
    it('refuses a body whose content-length is above the most, before a byte of it comes', async () => {
      const response = send({ url: 'https://archive.org/film.mp4' });
      const [request] = requests;

      request.respond(200, { 'content-length': String(MAX_HTTP_BODY_BYTES + 1) }, [], false);

      await expect(response).rejects.toMatchObject({
        name: 'HostError',
        code: 'too-large',
        message: expect.stringMatching(
          /^ctx\.http\.request was refused: the response of https:\/\/archive\.org\/film\.mp4 is larger than 16 MiB/
        ),
      });
      expect(request.aborted).toBe(true);
    });

    it('refuses a body that comes out larger than the most, an encoded one with a small content-length included', async () => {
      const cases: Record<string, string>[] = [{}, { 'content-encoding': 'br', 'content-length': '41' }];

      for (const headers of cases) {
        const response = send({ url: 'https://archive.org/' });
        const request = requests.at(-1) as FakeRequest;

        request.respond(200, headers, [Buffer.alloc(MAX_HTTP_BODY_BYTES), Buffer.alloc(1)], false);

        await expect(response).rejects.toMatchObject({ code: 'too-large' });
        expect(request.aborted).toBe(true);
      }
    });

    it('holds the body to the limit it is given, and names the call and the limit in its refusals', async () => {
      const purpose = { call: 'A request for an image', limit: { bytes: 2 * 2 ** 20, reason: 'the most it may hold' } };
      const declared = send({ url: 'https://archive.org/a.png' }, SITES, purpose);

      requests[0].respond(200, { 'content-length': String(2 * 2 ** 20 + 1) }, [], false);

      await expect(declared).rejects.toMatchObject({
        code: 'too-large',
        message:
          'A request for an image was refused: the response of https://archive.org/a.png is larger than 2 MiB, the most it may hold',
      });

      const counted = send({ url: 'https://archive.org/b.png' }, SITES, purpose);

      requests[1].respond(200, {}, [Buffer.alloc(2 * 2 ** 20), Buffer.alloc(1)], false);

      await expect(counted).rejects.toMatchObject({ code: 'too-large' });
      await expect(send({ url: 'https://example.com/' }, SITES, purpose)).rejects.toMatchObject({
        code: 'forbidden',
        message: 'A request for an image was refused: https://example.com/ is not on a site the plugin declares',
      });
    });

    it('hands over a body of exactly the most', async () => {
      const response = send({ url: 'https://archive.org/' });

      requests[0].respond(200, { 'content-length': String(MAX_HTTP_BODY_BYTES) }, [Buffer.alloc(MAX_HTTP_BODY_BYTES)]);

      expect((await response).body.byteLength).toBe(MAX_HTTP_BODY_BYTES);
    });

    it('takes the content-length of a response with no body for no body', async () => {
      const head = send({ url: 'https://archive.org/film.mp4', method: 'HEAD' });

      requests[0].respond(200, { 'content-length': String(64 * 2 ** 20) });

      expect(await head).toMatchObject({ status: 200, headers: { 'content-length': String(64 * 2 ** 20) } });
      expect((await head).body.byteLength).toBe(0);

      const notModified = send({ url: 'https://archive.org/' });

      requests[1].respond(304, { 'content-length': String(MAX_HTTP_BODY_BYTES + 1) });

      expect(await notModified).toMatchObject({ status: 304 });
    });
  });

  describe('waiting', () => {
    it('stops a request for which no byte comes for 30 seconds before its headers', async () => {
      const response = send({ url: 'https://archive.org/' });
      const failure = expect(response).rejects.toMatchObject({
        name: 'HostError',
        code: 'network',
        message: 'ctx.http.request failed: no data came from https://archive.org/ for 30 seconds',
      });

      await vi.advanceTimersByTimeAsync(30_000);

      await failure;
      expect(requests[0].aborted).toBe(true);
    });

    it('stops a request for which no byte comes for 30 seconds between the pieces of its body', async () => {
      const response = send({ url: 'https://archive.org/' });
      const failure = expect(response).rejects.toMatchObject({ code: 'network' });
      const body = requests[0].respond(200, {}, ['a'], false);

      await vi.advanceTimersByTimeAsync(29_000);
      body.emit('data', Buffer.from('b'));
      await vi.advanceTimersByTimeAsync(29_000);
      body.emit('data', Buffer.from('c'));
      await vi.advanceTimersByTimeAsync(30_000);

      await failure;
    });

    it('waits as long as bytes keep coming, a redirect included', async () => {
      const response = send({ url: 'https://archive.org/' });
      const [request] = requests;

      await vi.advanceTimersByTimeAsync(29_000);
      request.emit('redirect', 301, 'GET', 'https://www.archive.org/', {});
      await vi.advanceTimersByTimeAsync(29_000);

      const body = request.respond(200, {}, [], false);

      await vi.advanceTimersByTimeAsync(29_000);
      body.emit('end');

      expect(await response).toMatchObject({ url: 'https://www.archive.org/', status: 200 });
    });
  });

  describe('cancelling', () => {
    it('stops the request once the signal is aborted, and rejects with an AbortError', async () => {
      const response = send({ url: 'https://archive.org/' });

      requests[0].respond(200, {}, ['partial'], false);
      controller.abort();

      await expect(response).rejects.toMatchObject({ name: 'AbortError' });
      expect(requests[0].aborted).toBe(true);
    });

    it('makes no request once the signal is aborted', async () => {
      controller.abort();

      await expect(send({ url: 'https://archive.org/' })).rejects.toMatchObject({ name: 'AbortError' });
      expect(requests).toEqual([]);
    });
  });

  describe('failures', () => {
    it("tells the gate's refusal as forbidden, with its reason", async () => {
      const response = send({ url: 'https://archive.org/' });

      outcomes.set('archive.org:443', {
        kind: 'refused',
        reason: 'archive.org resolves to 192.168.1.5, none of which',
      });
      requests[0].emit('error', new Error('net::ERR_SOCKS_CONNECTION_FAILED'));

      await expect(response).rejects.toMatchObject({
        name: 'HostError',
        code: 'forbidden',
        message: 'ctx.http.request was refused: archive.org resolves to 192.168.1.5, none of which',
      });
    });

    it('watches the host of every redirect, and tells what the gate noted for it', async () => {
      const response = send({ url: 'http://archive.org/' });

      requests[0].emit('redirect', 301, 'GET', 'http://localhost:8080/', {});
      outcomes.set('localhost:8080', {
        kind: 'failed',
        reason: 'localhost could not be reached at port 8080: refused',
      });
      requests[0].emit('error', new Error('net::ERR_SOCKS_CONNECTION_FAILED'));

      await expect(response).rejects.toMatchObject({
        code: 'network',
        message: 'ctx.http.request failed: localhost could not be reached at port 8080: refused',
      });
      expect(watched).toEqual(['archive.org:80', 'localhost:8080']);
      expect(stopped).toEqual(['archive.org:80', 'localhost:8080']);
    });

    it('tells a request the filter cancels as forbidden', async () => {
      const response = send({ url: 'https://archive.org/' });

      requests[0].emit('error', new Error('net::ERR_BLOCKED_BY_CLIENT'));

      await expect(response).rejects.toMatchObject({
        code: 'forbidden',
        message: 'ctx.http.request was refused: https://archive.org/ is not on a site the plugin declares',
      });
    });

    it('tells any other failure as network, with the address and the error', async () => {
      const response = send({ url: 'https://archive.org/' });

      requests[0].emit('error', new Error('net::ERR_CERT_DATE_INVALID'));

      await expect(response).rejects.toMatchObject({
        code: 'network',
        message: 'ctx.http.request failed: https://archive.org/: net::ERR_CERT_DATE_INVALID',
      });
    });

    it('tells a response that breaks off as network', async () => {
      const response = send({ url: 'https://archive.org/' });

      requests[0].respond(200, {}, ['partial'], false).emit('aborted');

      await expect(response).rejects.toMatchObject({
        code: 'network',
        message: 'ctx.http.request failed: the response of https://archive.org/ broke off',
      });
    });
  });
});
