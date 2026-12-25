import { connect, createServer } from 'node:net';
import type { AddressInfo, Server, Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { startGate } from './gate';
import type { Gate, ResolvedAddress } from './gate';

const SUCCEEDED = 0;
const NOT_ALLOWED = 2;
const HOST_UNREACHABLE = 4;
const CONNECTION_REFUSED = 5;

let gate: Gate;
let sites: string[];
let resolve: Mock<(name: string) => Promise<ResolvedAddress[]>>;
let echo: Server;
let echoPort: number;
const clients: Socket[] = [];

beforeEach(async () => {
  sites = [];
  resolve = vi.fn<(name: string) => Promise<ResolvedAddress[]>>();
  echo = createServer((socket) => {
    socket.on('error', () => undefined);
    socket.pipe(socket);
  });
  echoPort = await listen(echo, '127.0.0.1');
  gate = await startGate({ sites: () => sites, resolve });
});

afterEach(async () => {
  for (const client of clients.splice(0)) {
    client.destroy();
  }

  await gate.close();
  await new Promise((resolveClose) => echo.close(resolveClose));
});

function listen(server: Server, host: string): Promise<number> {
  return new Promise((resolveListen) => {
    server.listen(0, host, () => resolveListen((server.address() as AddressInfo).port));
  });
}

/** A port on 127.0.0.1 that nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer();
  const port = await listen(server, '127.0.0.1');

  await new Promise((resolveClose) => server.close(resolveClose));

  return port;
}

function portBytes(port: number): number[] {
  return [Math.floor(port / 256), port % 256];
}

/** A CONNECT to `host` at `port`, with the host sent as a domain name, as Chromium sends every host. */
function byName(host: string, port: number): Buffer {
  return Buffer.from([5, 1, 0, 3, host.length, ...Buffer.from(host), ...portBytes(port)]);
}

function byIpv4(address: string, port: number): Buffer {
  return Buffer.from([5, 1, 0, 1, ...address.split('.').map(Number), ...portBytes(port)]);
}

/** A CONNECT to `::1` at `port`, with the address sent as IPv6. */
function toIpv6Loopback(port: number): Buffer {
  return Buffer.from([5, 1, 0, 4, ...new Array<number>(15).fill(0), 1, ...portBytes(port)]);
}

/** The next bytes `socket` receives, or `null` once it closes with none. */
function next(socket: Socket): Promise<Buffer | null> {
  return new Promise((resolveNext) => {
    const done = (chunk: Buffer | null) => {
      socket.off('data', onData);
      socket.off('close', onClose);
      resolveNext(chunk);
    };
    const onData = (chunk: Buffer) => done(chunk);
    const onClose = () => done(null);

    socket.on('data', onData);
    socket.on('close', onClose);
  });
}

async function open(): Promise<Socket> {
  const socket = connect(gate.port, '127.0.0.1');

  clients.push(socket);
  socket.on('error', () => undefined);
  await new Promise((resolveConnect) => socket.once('connect', resolveConnect));

  return socket;
}

/** Greets the gate with the method without authentication, then sends `request`; gives the reply's code. */
async function ask(request: Buffer): Promise<{ socket: Socket; code: number | undefined }> {
  const socket = await open();

  socket.write(Buffer.from([5, 1, 0]));
  expect(await next(socket)).toEqual(Buffer.from([5, 0]));
  socket.write(request);

  const answer = await next(socket);

  return { socket, code: answer?.[1] };
}

async function echoes(socket: Socket): Promise<boolean> {
  socket.write('ping');

  return (await next(socket))?.toString() === 'ping';
}

describe('startGate', () => {
  it('tunnels to a declared address, sent as IPv4 or as a name, without resolving it', async () => {
    sites = ['127.0.0.1'];

    for (const request of [byIpv4('127.0.0.1', echoPort), byName('127.0.0.1', echoPort)]) {
      const { socket, code } = await ask(request);

      expect(code).toBe(SUCCEEDED);
      expect(await echoes(socket)).toBe(true);
    }

    expect(resolve).not.toHaveBeenCalled();
  });

  it("resolves localhost and reaches the user's computer, trying its addresses one after another", async () => {
    sites = ['localhost'];
    resolve.mockResolvedValue([
      { address: '::1', family: 6 },
      { address: '127.0.0.1', family: 4 },
    ]);

    const { socket, code } = await ask(byName('localhost', echoPort));

    expect(resolve).toHaveBeenCalledWith('localhost');
    expect(code).toBe(SUCCEEDED);
    expect(await echoes(socket)).toBe(true);
  });

  it('connects to the addresses the sites let a name reach, leaving out the others', async () => {
    sites = ['localhost'];
    resolve.mockResolvedValue([
      { address: '192.168.1.1', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);

    const { socket, code } = await ask(byName('localhost', echoPort));

    expect(code).toBe(SUCCEEDED);
    expect(await echoes(socket)).toBe(true);
  });

  it('refuses a host outside the sites before resolving it, and tells whoever watches it', async () => {
    sites = ['localhost'];

    const watch = gate.watch('example.com', 443);
    const { code } = await ask(byName('example.com', 443));

    expect(code).toBe(NOT_ALLOWED);
    expect(resolve).not.toHaveBeenCalled();
    expect(watch.outcome()).toEqual({ kind: 'refused', reason: 'example.com is not on a site the plugin declares' });
  });

  it('refuses a name that resolves only to addresses it may not reach, as DNS rebinding has it', async () => {
    sites = ['*'];
    resolve.mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);

    const watch = gate.watch('rebind.example', echoPort);
    const { code } = await ask(byName('rebind.example', echoPort));

    expect(code).toBe(NOT_ALLOWED);
    expect(watch.outcome()).toMatchObject({
      kind: 'refused',
      reason: expect.stringMatching(/^rebind\.example resolves to 127\.0\.0\.1, none of which it may reach/),
    });
  });

  it('reads the sites anew for every connection, and refuses every one while there are none', async () => {
    expect((await ask(byIpv4('127.0.0.1', echoPort))).code).toBe(NOT_ALLOWED);

    sites = ['127.0.0.1'];

    expect((await ask(byIpv4('127.0.0.1', echoPort))).code).toBe(SUCCEEDED);
  });

  it('checks an IPv6 address against the sites as URL writes it, whichever way it is sent', async () => {
    const port = await closedPort();

    sites = ['127.0.0.1'];

    expect((await ask(toIpv6Loopback(port))).code).toBe(NOT_ALLOWED);
    expect((await ask(byName('::1', port))).code).toBe(NOT_ALLOWED);

    sites = ['[::1]'];

    expect((await ask(toIpv6Loopback(port))).code).toBe(CONNECTION_REFUSED);
    expect((await ask(byName('::1', port))).code).toBe(CONNECTION_REFUSED);
  });

  it('tells a name that does not resolve as failed', async () => {
    sites = ['*'];
    resolve.mockRejectedValue(new Error('net::ERR_NAME_NOT_RESOLVED'));

    const watch = gate.watch('nowhere.example', 80);

    expect((await ask(byName('nowhere.example', 80))).code).toBe(HOST_UNREACHABLE);
    expect(watch.outcome()).toEqual({
      kind: 'failed',
      reason: 'nowhere.example could not be resolved: net::ERR_NAME_NOT_RESOLVED',
    });
  });

  it('tells a connection nothing answers as failed', async () => {
    const port = await closedPort();

    sites = ['127.0.0.1'];

    const watch = gate.watch('127.0.0.1', port);

    expect((await ask(byIpv4('127.0.0.1', port))).code).toBe(CONNECTION_REFUSED);
    expect(watch.outcome()).toMatchObject({
      kind: 'failed',
      reason: expect.stringMatching(new RegExp(`^127\\.0\\.0\\.1 could not be reached at port ${port}: `)),
    });
  });

  it('notes only for the host and port watched, and until the watch stops', async () => {
    const watched = gate.watch('example.com', 80);
    const stopped = gate.watch('example.com', 80);

    stopped.stop();
    await ask(byName('example.com', 443));

    expect(watched.outcome()).toBeUndefined();

    await ask(byName('example.com', 80));

    expect(watched.outcome()).toMatchObject({ kind: 'refused' });
    expect(stopped.outcome()).toBeUndefined();
  });

  it('closes a client that does not speak SOCKS5', async () => {
    const socket = await open();

    socket.write(Buffer.from([4, 1, 0, 80, 127, 0, 0, 1, 0]));

    expect(await next(socket)).toBeNull();
  });

  it('takes no method but the one without authentication', async () => {
    const socket = await open();

    socket.write(Buffer.from([5, 1, 2]));

    expect(await next(socket)).toEqual(Buffer.from([5, 0xff]));
  });

  it('takes no command but CONNECT, and no address of a type SOCKS5 does not have', async () => {
    sites = ['127.0.0.1'];

    expect((await ask(Buffer.from([5, 2, 0, 1, 127, 0, 0, 1, ...portBytes(echoPort)]))).code).toBe(7);
    expect((await ask(Buffer.from([5, 3, 0, 1, 127, 0, 0, 1, ...portBytes(echoPort)]))).code).toBe(7);
    expect((await ask(Buffer.from([5, 1, 0, 2, 127, 0, 0, 1, ...portBytes(echoPort)]))).code).toBe(8);
  });

  it('closes the other end of a tunnel when one end closes', async () => {
    sites = ['127.0.0.1'];

    const upstreamClosed = new Promise((resolveClosed) => {
      echo.once('connection', (socket: Socket) => socket.once('close', () => resolveClosed('closed')));
    });
    const { socket } = await ask(byIpv4('127.0.0.1', echoPort));

    socket.destroy();

    await expect(upstreamClosed).resolves.toBe('closed');
  });

  it('stops listening and closes its tunnels once closed', async () => {
    sites = ['127.0.0.1'];

    const { socket } = await ask(byIpv4('127.0.0.1', echoPort));
    const closed = next(socket);

    await gate.close();

    expect(await closed).toBeNull();
    await expect(
      new Promise((resolveConnect, reject) => {
        const late = connect(gate.port, '127.0.0.1');

        late.once('connect', resolveConnect);
        late.once('error', reject);
      })
    ).rejects.toMatchObject({ code: 'ECONNREFUSED' });

    gate = await startGate({ sites: () => sites, resolve });
  });
});
