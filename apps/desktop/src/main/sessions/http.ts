import { createHostError } from '@wissel/sdk';
import type { HttpRequest } from '@wissel/sdk';
import { MAX_HTTP_BODY_BYTES, sitesAllow } from '@wissel/sdk/schemas';
import type { ContextCallResult } from '@wissel/sdk/schemas';
import type { ClientRequest, ClientRequestConstructorOptions, IncomingMessage } from 'electron';

import type { Gate, GateWatch } from './gate';

/** How long a request waits for a byte: before the headers of its response, and between the pieces of its body. */
const STALL_TIMEOUT = 30_000;

/** The statuses whose responses have no body. */
const BODILESS_STATUSES = new Set([204, 304]);

/** The response to a request, as the host hands it to the plugin. */
export type HttpResponse = ContextCallResult<'http.request'>;

/** What a request of a plugin is made with. */
export interface RequestContext {
  /** Opens a request in the plugin's session, with `options`, as `net.request` does. */
  open(options: ClientRequestConstructorOptions): ClientRequest;
  /** The gate of the plugin's session. */
  gate: Pick<Gate, 'watch'>;
  /** The sites the plugin may reach at the time. */
  sites(): readonly string[];
  /** Aborted once the run that made the request is cancelled or over. */
  signal: AbortSignal;
}

/**
 * Makes `request`, a request of `ctx.http` that parsed, in the plugin's session (ADR-0020), with the session's cookies,
 * and resolves with its response: the address it finally reached, its status, its headers with lower-case names, a
 * header repeated joined with commas, `Set-Cookie` left out, and its body, decoded as the session decodes it, in bytes
 * of their own. Redirects are followed one at a time, each only to an `http:` or `https:` address on the plugin's
 * sites. It rejects with a `HostError`: `forbidden` for an address outside the sites, refused before the request, at a
 * redirect, by the gate or by the session's filter; `too-large` for a body above `MAX_HTTP_BODY_BYTES`, by its
 * `content-length` when it is not encoded, or as its bytes come; `network` for a request that fails on the way or
 * for which no byte comes for 30 seconds, before the headers or between the pieces of the body. Once `signal` is
 * aborted, the request is stopped and the promise rejects with an `AbortError`.
 */
export function makeRequest(
  request: HttpRequest,
  { open, gate, sites, signal }: RequestContext
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(cancelled());
      return;
    }

    let current = request.url;

    if (!sitesAllow(sites(), new URL(current).hostname)) {
      reject(refused(`${current} is not on a site the plugin declares`));
      return;
    }

    const method = request.method ?? 'GET';
    const outgoing = open({
      url: request.url,
      method,
      useSessionCookies: true,
      redirect: 'manual',
      referrerPolicy: 'unsafe-url',
    });
    const watches: GateWatch[] = [];
    let stall: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    function finish(): void {
      settled = true;
      clearTimeout(stall);
      signal.removeEventListener('abort', onAbort);

      for (const watch of watches) {
        watch.stop();
      }
    }

    function succeed(response: HttpResponse): void {
      if (!settled) {
        finish();
        resolve(response);
      }
    }

    /** Rejects with `error`, aborting the request unless it is already over. */
    function fail(error: Error, over = false): void {
      if (!settled) {
        finish();

        if (!over) {
          outgoing.abort();
        }

        reject(error);
      }
    }

    function touch(): void {
      clearTimeout(stall);
      stall = setTimeout(() => fail(failed(`no data came from ${current} for 30 seconds`)), STALL_TIMEOUT);
    }

    function onAbort(): void {
      fail(cancelled());
    }

    function watch(url: string): void {
      const { hostname, port, protocol } = new URL(url);

      watches.push(gate.watch(hostname, Number(port) || (protocol === 'https:' ? 443 : 80)));
    }

    function receive(response: IncomingMessage): void {
      const headers = headersOf(response.headers);
      const chunks: Buffer[] = [];
      let size = 0;

      touch();

      if (hasBody(method, response.statusCode) && declaresTooMuch(headers)) {
        fail(tooLarge(request.url));
        return;
      }

      response.on('data', (chunk) => {
        touch();
        size += chunk.length;

        if (size > MAX_HTTP_BODY_BYTES) {
          fail(tooLarge(request.url));
          return;
        }

        chunks.push(chunk);
      });
      response.on('end', () =>
        succeed({ url: current, status: response.statusCode, headers, body: joined(chunks, size) })
      );
      response.on('aborted', () => fail(failed(`the response of ${current} broke off`)));
      response.on('error', (error) => fail(failed(`${current}: ${error.message}`)));
    }

    /** The error a request that failed with `error` rejects with, the gate's word on it first. */
    function rejection(error: Error): Error {
      if (error.message.includes('ERR_SOCKS_CONNECTION_FAILED')) {
        const outcome = watches.map((entry) => entry.outcome()).find((noted) => noted !== undefined);

        if (outcome) {
          return outcome.kind === 'refused' ? refused(outcome.reason) : failed(outcome.reason);
        }
      }

      if (error.message.includes('ERR_BLOCKED_BY_CLIENT')) {
        return refused(`${current} is not on a site the plugin declares`);
      }

      return failed(`${current}: ${error.message}`);
    }

    signal.addEventListener('abort', onAbort, { once: true });
    watch(current);

    outgoing.on('redirect', (_status, _method, redirectUrl) => {
      const target = URL.parse(redirectUrl);

      touch();

      if (
        target === null ||
        (target.protocol !== 'http:' && target.protocol !== 'https:') ||
        !sitesAllow(sites(), target.hostname)
      ) {
        fail(refused(`${current} redirects to ${redirectUrl}, which is not on a site the plugin declares`));
        return;
      }

      current = redirectUrl;
      watch(current);
      outgoing.followRedirect();
    });
    outgoing.on('response', receive);
    outgoing.on('error', (error) => fail(rejection(error), true));

    for (const [name, value] of Object.entries(request.headers ?? {})) {
      outgoing.setHeader(name, value);
    }

    if (request.body !== undefined) {
      const { body } = request;

      outgoing.write(typeof body === 'string' ? body : Buffer.from(body.buffer, body.byteOffset, body.byteLength));
    }

    touch();
    outgoing.end();
  });
}

/** The headers of a response as the plugin gets them: lower-case names, a repeated header joined, no `Set-Cookie`. */
function headersOf(raw: Record<string, string | string[]>): Record<string, string> {
  const headers: Record<string, string> = {};

  for (const [name, value] of Object.entries(raw)) {
    const lowerCase = name.toLowerCase();

    if (lowerCase !== 'set-cookie') {
      headers[lowerCase] = Array.isArray(value) ? value.join(', ') : value;
    }
  }

  return headers;
}

function hasBody(method: string, status: number): boolean {
  return method !== 'HEAD' && status >= 200 && !BODILESS_STATUSES.has(status);
}

/**
 * Whether `headers` declare a body larger than the most a response hands over. A `content-length` counts only for a
 * body that is not encoded: an encoded one, decoded on the way, may come out larger than it says.
 */
function declaresTooMuch(headers: Record<string, string>): boolean {
  const encoding = headers['content-encoding'];

  if (encoding !== undefined && encoding !== 'identity') {
    return false;
  }

  return Number(headers['content-length']) > MAX_HTTP_BODY_BYTES;
}

/** The bytes of `chunks`, `size` of them in all, in an array of their own. */
function joined(chunks: readonly Buffer[], size: number): Uint8Array<ArrayBuffer> {
  const body = new Uint8Array(size);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }

  return body;
}

function refused(reason: string): Error {
  return createHostError({ code: 'forbidden', message: `ctx.http.request was refused: ${reason}` });
}

function failed(reason: string): Error {
  return createHostError({ code: 'network', message: `ctx.http.request failed: ${reason}` });
}

function tooLarge(url: string): Error {
  return createHostError({
    code: 'too-large',
    message: `ctx.http.request was refused: the response of ${url} is larger than 16 MiB, the most ctx.http hands to a plugin; a file this large is a download`,
  });
}

function cancelled(): Error {
  return new DOMException('The request was cancelled', 'AbortError');
}
