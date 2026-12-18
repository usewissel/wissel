import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { app, BrowserWindow, MessageChannelMain, protocol, session } from 'electron';
import type { MessagePortMain, Session, WebPreferences } from 'electron';

import loaderPath from '../../sandbox/loader?modulePath';
import pluginPath from '../../sandbox/spike-plugin?modulePath';

export const SCHEME = 'wissel-plugin';
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const LOADER_HTML =
  '<!doctype html><html><head><meta charset="utf-8" />' +
  '<script type="module" src="/__wissel/loader.js"></script></head><body></body></html>';

const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

export interface SandboxMessage {
  type: string;
  [key: string]: unknown;
}

export interface SandboxOptions {
  /** Extra headers on the loader page's response, next to its Content Security Policy. */
  loaderHeaders?: Record<string, string>;
  /** Files written into the plugin's folder next to its code, by path relative to it. */
  files?: Record<string, string | Uint8Array>;
  /** Handlers for `ctx.call` beyond `echo`, by method; a handler may return a promise. */
  calls?: Record<string, (payload: unknown) => unknown>;
  webPreferences?: WebPreferences;
  /** The partition of the window's session; the plugin's own by default. */
  partition?: string;
  /** Runs after the window is created and before it loads the loader page. */
  prepare?: (sandbox: Sandbox) => void | Promise<void>;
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
    readonly pluginDir: string,
    private readonly options: SandboxOptions = {}
  ) {
    this.session = session.fromPartition(options.partition ?? `plugin:${pluginId}`);
    this.session.protocol.handle(SCHEME, (request) => this.serve(request));

    this.window = new BrowserWindow({
      show: false,
      webPreferences: {
        session: this.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: join(import.meta.dirname, '../preload/sandbox.cjs'),
        ...options.webPreferences,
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
      return new Response(LOADER_HTML, {
        headers: { 'content-type': 'text/html', 'content-security-policy': CSP, ...this.options.loaderHeaders },
      });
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
    if (message.type === 'call') {
      const method = String(message.method);
      const handler = method === 'echo' ? (payload: unknown) => payload : this.options.calls?.[method];

      void Promise.resolve(handler?.(message.payload)).then((result) => {
        this.port.postMessage({ type: 'result', id: message.id, result });
      });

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

  onMessage(listener: (message: SandboxMessage) => void): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  waitFor(types: string[], timeoutMs = 10_000): Promise<SandboxMessage> {
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        stop();
        reject(new Error(`timed out waiting for ${types.join(' or ')}`));
      }, timeoutMs);
      const stop = this.onMessage((message) => {
        if (types.includes(message.type)) {
          clearTimeout(timer);
          stop();
          resolvePromise(message);
        }
      });
    });
  }

  /**
   * Runs the spike plugin's `handle` with `https://suite.test/<suite>`, whose path names the suite and whose query
   * carries its parameters, and resolves with what it reported. `harden` lists what the loader removes from the
   * page before it imports the plugin.
   */
  async run(suite: string, options: { timeoutMs?: number; harden?: string[] } = {}): Promise<SandboxMessage[]> {
    const from = this.messages.length;

    this.send({ type: 'run', url: `https://suite.test/${suite}`, entry: '/plugin.js', harden: options.harden ?? [] });
    const end = await this.waitFor(['done', 'error'], options.timeoutMs ?? 20_000);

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
export async function openSandbox(
  pluginId: string,
  options: SandboxOptions = {}
): Promise<{ sandbox: Sandbox; readyMs: number }> {
  const pluginDir = join(app.getPath('userData'), 'plugins', pluginId);

  await mkdir(pluginDir, { recursive: true });
  await copyFile(pluginPath, join(pluginDir, 'plugin.js'));
  for (const [path, content] of Object.entries(options.files ?? {})) {
    await writeFile(join(pluginDir, path), content);
  }

  const started = performance.now();
  const sandbox = new Sandbox(pluginId, pluginDir, options);
  const ready = sandbox.waitFor(['ready']);

  await options.prepare?.(sandbox);
  await sandbox.load();
  await ready;

  return { sandbox, readyMs: Math.round(performance.now() - started) };
}
