import { createHostError } from '@wissel/sdk';
import type { HttpRequest } from '@wissel/sdk';
import { sitesAllow } from '@wissel/sdk/schemas';
import type { ClientRequest, ClientRequestConstructorOptions, IncomingMessage } from 'electron';

import type { Gate, GateWatch } from './gate';

/** How long a request waits for a byte: before the headers of its response, and between the pieces of its body. */
const STALL_TIMEOUT = 30_000;

/** The statuses whose responses have no body. */
const BODILESS_STATUSES = new Set([204, 304]);

/** A response as `net.request` gives it: a `Readable` at run time, which Electron's types do not say. */
type ResponseStream = IncomingMessage & Pick<NodeJS.ReadableStream, 'pause' | 'resume'>;

/** What a request in a plugin's session is made with. */
export interface RequestContext {
  /** Opens a request in the plugin's session, with `options`, as `net.request` does. */
  open(options: ClientRequestConstructorOptions): ClientRequest;
  /** The gate of the plugin's session. */
  gate: Pick<Gate, 'watch'>;
  /** The sites the plugin may reach at the time. */
  sites(): readonly string[];
  /** Stops the request once aborted, as when the run that wants it is cancelled or over. */
  signal: AbortSignal;
  /** What the request is made for, which its errors name first, such as `ctx.http.request`. */
  call: string;
}

/**
 * The head of a response: the address the request finally reached, its status, and its headers with lower-case names,
 * a header repeated joined with commas, `Set-Cookie` left out.
 */
export interface ResponseHead {
  url: string;
  status: number;
  headers: Record<string, string>;
}

/** What a request makes of the body of its response. */
export interface BodyReader<T> {
  /**
   * Takes the next piece of the body. While a promise it returns is pending, the response waits, and no time counts
   * towards the 30 seconds without a byte. What it throws or rejects with stops the request.
   */
  chunk(bytes: Buffer): void | Promise<void>;
  /** What the request resolves with once the body is over and its last piece is taken. What it throws stops it. */
  end(): T;
}

/**
 * Makes `request` in the plugin's session (ADR-0020), with the session's cookies, and once its response comes, hands
 * the response's head to `read`, which gives the reader its body goes to, or throws to stop the request. Redirects are
 * followed one at a time, each only to an `http:` or `https:` address on the plugin's sites. It resolves with what
 * the reader's `end` gives, and rejects with what `read` or the reader throws, or with a `HostError` whose message
 * starts with `call`: `forbidden` for an address outside the sites, refused before the request, at a redirect, by the
 * gate or by the session's filter; `network` for a request that fails on the way or for which no byte comes for 30
 * seconds, before the headers or between the pieces of the body. Once `signal` is aborted, the request is stopped and
 * the promise rejects with an `AbortError`.
 */
export function sendRequest<T>(
  request: HttpRequest,
  { open, gate, sites, signal, call }: RequestContext,
  read: (head: ResponseHead) => BodyReader<T>
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(cancelled());
      return;
    }

    let current = request.url;

    if (!sitesAllow(sites(), new URL(current).hostname)) {
      reject(refused(call, `${current} is not on a site the plugin declares`));
      return;
    }

    const outgoing = open({
      url: request.url,
      method: request.method ?? 'GET',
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

    function succeed(value: T): void {
      if (!settled) {
        finish();
        resolve(value);
      }
    }

    /** Rejects with `error`, aborting the request unless it is already over. */
    function fail(error: unknown, over = false): void {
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
      stall = setTimeout(() => fail(failed(call, `no data came from ${current} for 30 seconds`)), STALL_TIMEOUT);
    }

    function onAbort(): void {
      fail(cancelled());
    }

    function watch(url: string): void {
      const { hostname, port, protocol } = new URL(url);

      watches.push(gate.watch(hostname, Number(port) || (protocol === 'https:' ? 443 : 80)));
    }

    function receive(response: ResponseStream): void {
      let reader: BodyReader<T>;
      let taking: Promise<void> | undefined;

      touch();

      try {
        reader = read({ url: current, status: response.statusCode, headers: headersOf(response.headers) });
      } catch (error) {
        fail(error);
        return;
      }

      response.on('data', (chunk) => {
        let taken: void | Promise<void>;

        if (settled) {
          return;
        }

        try {
          taken = reader.chunk(chunk);
        } catch (error) {
          fail(error);
          return;
        }

        if (!taken) {
          touch();
          return;
        }

        clearTimeout(stall);
        response.pause();
        taking = taken.then(
          () => {
            if (!settled) {
              touch();
              response.resume();
            }
          },
          (error: unknown) => fail(error)
        );
      });
      response.on('end', () => {
        void Promise.resolve(taking).then(() => {
          if (settled) {
            return;
          }

          try {
            succeed(reader.end());
          } catch (error) {
            fail(error);
          }
        });
      });
      response.on('aborted', () => fail(failed(call, `the response of ${current} broke off`)));
      response.on('error', (error) => fail(failed(call, `${current}: ${error.message}`)));
    }

    /** The error a request that failed with `error` rejects with, the gate's word on it first. */
    function rejection(error: Error): Error {
      if (error.message.includes('ERR_SOCKS_CONNECTION_FAILED')) {
        const outcome = watches.map((entry) => entry.outcome()).find((noted) => noted !== undefined);

        if (outcome) {
          return outcome.kind === 'refused' ? refused(call, outcome.reason) : failed(call, outcome.reason);
        }
      }

      if (error.message.includes('ERR_BLOCKED_BY_CLIENT')) {
        return refused(call, `${current} is not on a site the plugin declares`);
      }

      return failed(call, `${current}: ${error.message}`);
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
        fail(refused(call, `${current} redirects to ${redirectUrl}, which is not on a site the plugin declares`));
        return;
      }

      current = redirectUrl;
      watch(current);
      outgoing.followRedirect();
    });
    outgoing.on('response', (response) => receive(response as ResponseStream));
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

/** Whether a response of `status` to a request of `method` has a body. */
export function hasBody(method: string, status: number): boolean {
  return method !== 'HEAD' && status >= 200 && !BODILESS_STATUSES.has(status);
}

/**
 * The bytes the body of a response holds by its `content-length`, which counts only for a body that is not encoded: an
 * encoded one, decoded on the way, holds another number of bytes. `undefined` when the headers do not tell.
 */
export function declaredLength(headers: Record<string, string>): number | undefined {
  const encoding = headers['content-encoding'];
  const length = headers['content-length'];

  if ((encoding !== undefined && encoding !== 'identity') || length === undefined || !/^\d+$/.test(length)) {
    return undefined;
  }

  return Number(length);
}

/** A request on the way that failed, or broke off, for `reason`. */
export function failed(call: string, reason: string): Error {
  return createHostError({ code: 'network', message: `${call} failed: ${reason}` });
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

function refused(call: string, reason: string): Error {
  return createHostError({ code: 'forbidden', message: `${call} was refused: ${reason}` });
}

function cancelled(): Error {
  return new DOMException('The request was cancelled', 'AbortError');
}
