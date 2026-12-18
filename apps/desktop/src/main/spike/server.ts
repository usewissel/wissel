import { createServer } from 'node:http';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ServerRequest {
  host: string;
  path: string;
  headers: IncomingHttpHeaders;
}

export interface SpikeServer {
  readonly requests: ServerRequest[];
  url(host: string, path: string): string;
  requestsTo(host: string): ServerRequest[];
  close(): Promise<void>;
}

const MB = 1024 * 1024;

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

/**
 * `/file?mb=N` sends N megabytes. `require=name:value` answers 403 unless the request carries that header;
 * `slow=1` sends 64 KB every 20 ms.
 */
function sendFile(req: IncomingMessage, res: ServerResponse, url: URL): void {
  const required = url.searchParams.get('require');

  if (required) {
    const [name = '', value] = required.split(':');

    if (req.headers[name.toLowerCase()] !== value) {
      json(res, 403, { missingHeader: name });

      return;
    }
  }

  const size = Math.round(Number(url.searchParams.get('mb') ?? '1') * MB);

  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': size,
    'content-disposition': 'attachment; filename="spike.bin"',
  });

  if (url.searchParams.get('slow') !== '1') {
    res.end(Buffer.alloc(size, 1));

    return;
  }

  const chunk = Buffer.alloc(64 * 1024, 1);
  let sent = 0;
  const timer = setInterval(() => {
    if (sent >= size) {
      clearInterval(timer);
      res.end();

      return;
    }

    const piece = chunk.subarray(0, Math.min(chunk.length, size - sent));

    res.write(piece);
    sent += piece.length;
  }, 20);

  res.on('close', () => clearInterval(timer));
}

function handle(req: IncomingMessage, res: ServerResponse, requests: ServerRequest[]): void {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'unknown'}`);

  requests.push({ host: url.hostname, path: `${url.pathname}${url.search}`, headers: req.headers });

  switch (url.pathname) {
    case '/echo':
      json(res, 200, { method: req.method, host: url.hostname, headers: req.headers });
      break;
    case '/set-cookie':
      res.setHeader('set-cookie', [
        `${url.searchParams.get('name') ?? 'c'}=${url.searchParams.get('value') ?? '1'}; Path=/; HttpOnly`,
      ]);
      json(res, 200, { set: true });
      break;
    case '/redirect':
      res.writeHead(302, { location: url.searchParams.get('to') ?? '/' });
      res.end();
      break;
    case '/page':
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><title>page</title><p>page</p>');
      break;
    case '/file':
      sendFile(req, res, url);
      break;
    default:
      json(res, 404, {});
  }
}

/** Serves every `*.test` host the spike maps to 127.0.0.1, on a random port, and records each request. */
export async function startServer(): Promise<SpikeServer> {
  const requests: ServerRequest[] = [];
  const server = createServer((req, res) => handle(req, res, requests));

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    requests,
    url: (host, path) => `http://${host}:${port}${path}`,
    requestsTo: (host) => requests.filter((request) => request.host === host),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
