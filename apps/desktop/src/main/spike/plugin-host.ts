import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { app, BrowserWindow, MessageChannelMain, protocol, session } from 'electron';
import type { MessagePortMain, Session } from 'electron';

import loaderPath from '../../sandbox/loader?modulePath';
import pluginPath from '../../sandbox/spike-plugin?modulePath';

export const SCHEME = 'wissel-plugin';
export const CSP = "default-src 'none'; script-src 'self'; connect-src 'self'";

const LOADER_HTML =
  '<!doctype html><html><head><meta charset="utf-8" />' +
  '<script type="module" src="/__wissel/loader.js"></script></head><body></body></html>';

const CONTENT_TYPES: Record<string, string> = { '.js': 'text/javascript', '.json': 'application/json' };

export interface SandboxMessage {
  type: string;
  [key: string]: unknown;
}

/** Must be called before the app is ready. */
export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

async function fileResponse(file: string): Promise<Response> {
  try {
    const body = await readFile(file);

    return new Response(body, {
      headers: { 'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream' },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

export class Sandbox {
  readonly messages: SandboxMessage[] = [];
  readonly requestedPaths: string[] = [];
  readonly blockedNavigations: string[] = [];
  readonly blockedWindowOpens: string[] = [];
  readonly window: BrowserWindow;
  readonly port: MessagePortMain;
  readonly session: Session;
  private readonly sandboxPort: MessagePortMain;
  private readonly listeners = new Set<(message: SandboxMessage) => void>();

  constructor(
    readonly pluginId: string,
    readonly pluginDir: string
  ) {
    this.session = session.fromPartition(`plugin:${pluginId}`);
    this.session.protocol.handle(SCHEME, (request) => this.serve(request));

    this.window = new BrowserWindow({
      show: false,
      webPreferences: {
        session: this.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: join(import.meta.dirname, '../preload/sandbox.cjs'),
      },
    });
    this.window.webContents.setWindowOpenHandler(({ url }) => {
      this.blockedWindowOpens.push(url);

      return { action: 'deny' };
    });
    this.window.webContents.on('will-navigate', (event) => {
      event.preventDefault();
      this.blockedNavigations.push(event.url);
    });

    const { port1, port2 } = new MessageChannelMain();

    this.port = port1;
    this.port.on('message', (event) => this.receive(event.data as SandboxMessage));
    this.port.start();
    this.sandboxPort = port2;
  }

  private serve(request: Request): Response | Promise<Response> {
    const url = new URL(request.url);

    this.requestedPaths.push(`${url.host}${url.pathname}`);

    if (url.host !== this.pluginId) {
      return new Response(null, { status: 404 });
    }

    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/') {
      return new Response(LOADER_HTML, { headers: { 'content-type': 'text/html', 'content-security-policy': CSP } });
    }

    if (pathname === '/__wissel/loader.js') {
      return fileResponse(loaderPath);
    }

    const file = resolve(this.pluginDir, `.${pathname}`);

    if (!file.startsWith(this.pluginDir + sep)) {
      return new Response(null, { status: 403 });
    }

    return fileResponse(file);
  }

  private receive(message: SandboxMessage): void {
    if (message.type === 'call' && message.method === 'echo') {
      this.port.postMessage({ type: 'result', id: message.id, result: message.payload });

      return;
    }

    this.messages.push(message);
    for (const listener of this.listeners) {
      listener(message);
    }
  }

  async load(): Promise<void> {
    await this.window.loadURL(`${SCHEME}://${this.pluginId}/`);
    this.window.webContents.postMessage('wissel:port', null, [this.sandboxPort]);
  }

  send(message: SandboxMessage): void {
    this.port.postMessage(message);
  }

  waitFor(types: string[], timeoutMs = 10_000): Promise<SandboxMessage> {
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(listener);
        reject(new Error(`timed out waiting for ${types.join(' or ')}`));
      }, timeoutMs);
      const listener = (message: SandboxMessage): void => {
        if (types.includes(message.type)) {
          clearTimeout(timer);
          this.listeners.delete(listener);
          resolvePromise(message);
        }
      };

      this.listeners.add(listener);
    });
  }

  /** Runs the spike plugin's `handle` with a link whose path names the suite, and resolves with what it reported. */
  async run(suite: string, timeoutMs = 20_000): Promise<SandboxMessage[]> {
    const from = this.messages.length;

    this.send({ type: 'run', url: `https://suite.test/${suite}`, entry: '/plugin.js' });
    const end = await this.waitFor(['done', 'error'], timeoutMs);

    if (end.type === 'error') {
      throw new Error(`plugin failed: ${String(end.error)}`);
    }

    return this.messages.slice(from).filter((message) => message.type === 'report');
  }

  close(): void {
    this.window.destroy();
  }
}

/** Installs the spike plugin under `pluginId`, opens its sandbox and waits until its loader holds the port. */
export async function openSandbox(pluginId: string): Promise<{ sandbox: Sandbox; readyMs: number }> {
  const pluginDir = join(app.getPath('userData'), 'plugins', pluginId);

  await mkdir(pluginDir, { recursive: true });
  await copyFile(pluginPath, join(pluginDir, 'plugin.js'));

  const started = performance.now();
  const sandbox = new Sandbox(pluginId, pluginDir);
  const ready = sandbox.waitFor(['ready']);

  await sandbox.load();
  await ready;

  return { sandbox, readyMs: Math.round(performance.now() - started) };
}
