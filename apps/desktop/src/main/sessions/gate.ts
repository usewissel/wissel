import { connect, createServer, isIP } from 'node:net';
import type { LookupFunction, Socket } from 'node:net';
import { sitesAllow, sitesAllowAddress } from '@wissel/sdk/schemas';

const VERSION = 5;
const NO_AUTHENTICATION = 0;
const NO_ACCEPTABLE_METHOD = 0xff;
const CONNECT = 1;

const IPV4 = 1;
const DOMAIN_NAME = 3;
const IPV6 = 4;

/** The replies of SOCKS5 the gate gives (RFC 1928). */
const REPLY = {
  succeeded: 0,
  notAllowed: 2,
  hostUnreachable: 4,
  connectionRefused: 5,
  commandNotSupported: 7,
  addressTypeNotSupported: 8,
} as const;

/** An address a name resolved to. */
export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

/**
 * What kept the gate from a connection: it refused the host, which lies outside the plugin's sites, or it could not
 * reach it, since its name did not resolve or nothing answered.
 */
export interface GateOutcome {
  kind: 'refused' | 'failed';
  reason: string;
}

/** What the gate noted about the connections to one host and port since the watch began. */
export interface GateWatch {
  /** The last refusal or failure noted, if there was one. */
  outcome(): GateOutcome | undefined;
  /** Stops noting. */
  stop(): void;
}

/** A plugin's gate, listening on 127.0.0.1. */
export interface Gate {
  readonly port: number;
  /** Starts noting what keeps the gate from connections to `hostname`, as `URL` gives it, at `port`. */
  watch(hostname: string, port: number): GateWatch;
  /** Stops listening, and closes every connection that goes through the gate. */
  close(): Promise<void>;
}

export interface GateOptions {
  /** The sites the plugin may reach at the time, none while it may not run. */
  sites(): readonly string[];
  /** Resolves `name` to its addresses, as the plugin's session resolves it. */
  resolve(name: string): Promise<ResolvedAddress[]>;
}

interface Reader {
  /** Resolves with the next `size` bytes the socket sends; rejects once it is closed. */
  take(size: number): Promise<Buffer>;
  /** Stops reading, and hands what was read past the last `take` back to the socket. */
  release(): void;
}

/**
 * Starts a gate for a plugin: a SOCKS5 proxy on 127.0.0.1, at a port the system picks, through which the plugin's
 * session makes every connection, so that the plugin's sites hold for each one, whatever in the session made it. The
 * gate takes the method without authentication alone and the command CONNECT alone. It lets a connection through only
 * to a host on `sites()`, checked before its name is resolved, and only to the addresses `resolve` gives that the
 * sites let the name reach (`sitesAllowAddress`), refusing it if there is none. It connects to those addresses alone,
 * one after another as Happy Eyeballs does, so a name that resolves elsewhere a moment later cannot lead the
 * connection anywhere else. What keeps it from a connection is noted for whoever watches the host and port.
 */
export async function startGate({ sites, resolve }: GateOptions): Promise<Gate> {
  const watches = new Map<string, Set<{ outcome?: GateOutcome }>>();
  const sockets = new Set<Socket>();

  /**
   * Keeps `socket` until it closes, for `close`. An error closes a socket, and the gate acts on the close; the error
   * listener only keeps the error from being thrown.
   */
  function track(socket: Socket): void {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
  }

  function note(hostname: string, port: number, outcome: GateOutcome): void {
    for (const watch of watches.get(`${hostname}:${port}`) ?? []) {
      watch.outcome = outcome;
    }
  }

  /** Connects to `host` at `port` within the plugin's sites, or tells with which reply and why it does not. */
  async function reach(
    host: string,
    port: number,
    client: Socket
  ): Promise<{ upstream: Socket } | { reply: number; outcome: GateOutcome }> {
    const hostname = hostnameOf(host);
    const allowed = sites();

    if (!sitesAllow(allowed, hostname)) {
      return refused(`${hostname} is not on a site the plugin declares`);
    }

    const family = isIP(host);
    let addresses: ResolvedAddress[];

    try {
      addresses = family === 4 || family === 6 ? [{ address: host, family }] : await resolve(host);
    } catch (error) {
      return failed(REPLY.hostUnreachable, `${hostname} could not be resolved: ${messageOf(error)}`);
    }

    const reachable = addresses.filter(({ address }) => sitesAllowAddress(allowed, hostname, address));

    if (reachable.length === 0) {
      const found = addresses.map(({ address }) => address).join(', ') || 'no address';

      return refused(
        `${hostname} resolves to ${found}, none of which it may reach: a name reaches only public addresses, ` +
          'and localhost only this computer'
      );
    }

    try {
      return { upstream: await connectTo(host, port, reachable, client) };
    } catch (error) {
      return failed(REPLY.connectionRefused, `${hostname} could not be reached at port ${port}: ${messageOf(error)}`);
    }
  }

  async function serve(client: Socket): Promise<void> {
    const input = reader(client);
    const [version, count] = await input.take(2);

    if (version !== VERSION) {
      client.destroy();
      return;
    }

    if (!(await input.take(count)).includes(NO_AUTHENTICATION)) {
      client.end(Buffer.from([VERSION, NO_ACCEPTABLE_METHOD]));
      return;
    }

    client.write(Buffer.from([VERSION, NO_AUTHENTICATION]));

    const [requestVersion, command, , type] = await input.take(4);

    if (requestVersion !== VERSION) {
      client.destroy();
      return;
    }

    if (command !== CONNECT) {
      client.end(reply(REPLY.commandNotSupported));
      return;
    }

    const host = await readHost(input, type);

    if (host === undefined) {
      client.end(reply(REPLY.addressTypeNotSupported));
      return;
    }

    const port = (await input.take(2)).readUInt16BE(0);
    const reached = await reach(host, port, client);

    if ('reply' in reached) {
      note(hostnameOf(host), port, reached.outcome);
      client.end(reply(reached.reply));
      return;
    }

    const { upstream } = reached;

    if (client.destroyed) {
      upstream.destroy();
      return;
    }

    track(upstream);
    client.write(reply(REPLY.succeeded));
    input.release();

    const close = () => {
      client.destroy();
      upstream.destroy();
    };

    client.on('close', close);
    upstream.on('close', close);
    client.pipe(upstream);
    upstream.pipe(client);
  }

  const server = createServer((client) => {
    track(client);
    serve(client).catch(() => client.destroy());
  });

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));

  const address = server.address();

  if (address === null || typeof address === 'string') {
    throw new Error('The gate does not listen on a port');
  }

  return {
    port: address.port,
    watch(hostname, port) {
      const key = `${hostname}:${port}`;
      const watch: { outcome?: GateOutcome } = {};
      const set = watches.get(key) ?? new Set();

      set.add(watch);
      watches.set(key, set);

      return {
        outcome: () => watch.outcome,
        stop() {
          set.delete(watch);

          if (set.size === 0 && watches.get(key) === set) {
            watches.delete(key);
          }
        },
      };
    },
    close() {
      return new Promise((resolveClose) => {
        server.close(() => resolveClose());

        for (const socket of sockets) {
          socket.destroy();
        }
      });
    },
  };
}

function refused(reason: string): { reply: number; outcome: GateOutcome } {
  return { reply: REPLY.notAllowed, outcome: { kind: 'refused', reason } };
}

function failed(code: number, reason: string): { reply: number; outcome: GateOutcome } {
  return { reply: code, outcome: { kind: 'failed', reason } };
}

/** The reply of SOCKS5 with `code`, its bound address left empty. */
function reply(code: number): Buffer {
  return Buffer.from([VERSION, code, 0, IPV4, 0, 0, 0, 0, 0, 0]);
}

/** `host`, a host as SOCKS5 carries it, as `URL` writes it in a host name: an IPv6 address canonical and in brackets. */
function hostnameOf(host: string): string {
  return isIP(host) === 6 ? new URL(`http://[${host}]/`).hostname : host;
}

/** Reads the host of a request whose address is of `type`, or gives `undefined` for a type SOCKS5 does not have. */
async function readHost(input: Reader, type: number): Promise<string | undefined> {
  if (type === IPV4) {
    return [...(await input.take(4))].join('.');
  }

  if (type === DOMAIN_NAME) {
    const [length] = await input.take(1);

    return (await input.take(length)).toString('latin1');
  }

  if (type === IPV6) {
    const bytes = await input.take(16);
    const groups: string[] = [];

    for (let index = 0; index < 16; index += 2) {
      groups.push(bytes.readUInt16BE(index).toString(16));
    }

    return new URL(`http://[${groups.join(':')}]/`).hostname.slice(1, -1);
  }

  return undefined;
}

/**
 * Connects to `host` at `port` through `addresses` alone, trying them one after another; gives up on the connection
 * once `client` closes.
 */
function connectTo(host: string, port: number, addresses: ResolvedAddress[], client: Socket): Promise<Socket> {
  const lookup: LookupFunction = (_hostname, options, callback) => {
    if (options.all) {
      callback(null, addresses);
    } else {
      callback(null, addresses[0].address, addresses[0].family);
    }
  };

  return new Promise((resolveConnection, reject) => {
    const upstream = connect({ host, port, lookup, autoSelectFamily: true });
    const abandon = () => upstream.destroy();

    client.once('close', abandon);
    upstream.once('connect', () => {
      client.off('close', abandon);
      resolveConnection(upstream);
    });
    upstream.once('error', reject);
    upstream.once('close', () => reject(new Error('The connection closed before it was made')));
  });
}

function reader(socket: Socket): Reader {
  let buffered = Buffer.alloc(0);
  let waiting: { size: number; resolve(chunk: Buffer): void; reject(error: Error): void } | undefined;
  let closed = false;

  function flush(): void {
    if (waiting && buffered.length >= waiting.size) {
      const { size, resolve } = waiting;
      const chunk = buffered.subarray(0, size);

      waiting = undefined;
      buffered = buffered.subarray(size);
      resolve(chunk);
    }
  }

  const onData = (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk]);
    flush();
  };
  const onClose = () => {
    closed = true;
    waiting?.reject(new Error('The client closed the connection'));
    waiting = undefined;
  };

  socket.on('data', onData);
  socket.on('end', onClose);
  socket.on('close', onClose);

  return {
    take(size) {
      return new Promise((resolve, reject) => {
        if (closed) {
          reject(new Error('The client closed the connection'));
          return;
        }

        waiting = { size, resolve, reject };
        flush();
      });
    },
    release() {
      socket.off('data', onData);
      socket.off('end', onClose);
      socket.off('close', onClose);
      socket.pause();

      if (buffered.length > 0) {
        socket.unshift(buffered);
      }
    },
  };
}

function messageOf(error: unknown): string {
  if (error instanceof AggregateError) {
    return error.errors.map(messageOf).join('; ');
  }

  return error instanceof Error ? error.message : String(error);
}
