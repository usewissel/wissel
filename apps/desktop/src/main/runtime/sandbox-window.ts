import { join } from 'node:path';
import { BrowserWindow, MessageChannelMain, session } from 'electron';
import type { Session } from 'electron';

import loader from '../../sandbox/loader?modulePath';
import type { HostMessage } from '../../shared/sandbox/messages';
import { SANDBOX_PORT_CHANNEL } from '../../shared/sandbox/port';
import type { SandboxStart } from '../../shared/sandbox/port';
import type { PluginFiles } from '../plugins';

import { SANDBOX_SCHEME, serveSandbox } from './sandbox-protocol';

/** A proxy that leads nowhere, to which a sandbox's session sends every connection. */
const NO_NETWORK = '127.0.0.1:9';

/** A plugin's running sandbox, as the runtime drives it. */
export interface Sandbox {
  /** Posts `message` to the sandbox's loader. */
  post(message: HostMessage): void;
  /** Shows the sandbox's DevTools in a window of their own, in front of the other windows. */
  openDevTools(): void;
  /** Closes the sandbox's window, then clears the storage of its session. */
  close(): Promise<void>;
}

/** What a sandbox tells the runtime. */
export interface SandboxEvents {
  /** A message the sandbox's loader sent, as it came: the runtime parses it. */
  message(message: unknown): void;
  /** The sandbox is gone: its window was closed, or its process ended. */
  gone(): void;
  /** The sandbox's DevTools were closed. */
  devToolsClosed(): void;
}

/** How a sandbox's DevTools open: in front of the other windows, or, without `activate`, leaving the focus where it is. */
export interface DevToolsOptions {
  activate: boolean;
}

/**
 * Opens a sandbox for the plugin `id`, whose code is at `entry` among its files, telling `events` what it does. With
 * `devTools`, the sandbox's DevTools open before its page loads, so that they miss nothing the plugin's code does.
 */
export type OpenSandbox = (
  plugin: { id: string; entry: string },
  events: SandboxEvents,
  devTools?: DevToolsOptions
) => Promise<Sandbox>;

/**
 * Opens plugins' sandboxes, each serving the files `filesOf` gives for its plugin while the plugin may run. A sandbox is
 * a hidden window that is never shown, so that its timers run at full speed, with no Node and no dialogs, its sound
 * muted and WebRTC kept off UDP; its DevTools, once asked for, open in a window of their own. It runs in an in-memory
 * session of the plugin's own: that session serves the sandbox protocol, sends every connection, loopback included, to
 * a proxy that leads nowhere, and refuses every permission. The window gets its port once the loader's page has loaded.
 */
export function createSandboxOpener(filesOf: (id: string) => PluginFiles | undefined): OpenSandbox {
  const sessions = new Map<string, Promise<Session>>();

  function sessionOf(id: string): Promise<Session> {
    let ready = sessions.get(id);

    if (!ready) {
      ready = setUpSession(id, session.fromPartition(`sandbox:${id}`));
      sessions.set(id, ready);
    }

    return ready;
  }

  async function setUpSession(id: string, sandboxSession: Session): Promise<Session> {
    sandboxSession.protocol.handle(SANDBOX_SCHEME, (request) =>
      serveSandbox({ id, files: filesOf(id), loader }, request.url)
    );
    sandboxSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    sandboxSession.setPermissionCheckHandler(() => false);
    sandboxSession.setDevicePermissionHandler(() => false);
    await sandboxSession.setProxy({ proxyRules: NO_NETWORK, proxyBypassRules: '<-loopback>' });

    return sandboxSession;
  }

  return async ({ id, entry }, events, devTools) => {
    const sandboxSession = await sessionOf(id);
    const window = new BrowserWindow({
      show: false,
      webPreferences: {
        session: sandboxSession,
        preload: join(import.meta.dirname, '../preload/sandbox.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        disableDialogs: true,
      },
    });
    const { port1, port2 } = new MessageChannelMain();
    const showDevTools = (activate: boolean) =>
      window.webContents.openDevTools({ mode: 'detach', activate, title: `${id} — DevTools` });

    window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    window.webContents.setAudioMuted(true);
    window.webContents.on('devtools-closed', () => events.devToolsClosed());
    port1.on('message', ({ data }) => events.message(data));
    port1.on('close', () => events.gone());
    port1.start();

    if (devTools) {
      showDevTools(devTools.activate);
    }

    try {
      await window.loadURL(`${SANDBOX_SCHEME}://${id}/`);
    } catch (error) {
      window.destroy();
      port1.close();
      throw error;
    }

    window.webContents.postMessage(SANDBOX_PORT_CHANNEL, { entry } satisfies SandboxStart, [port2]);

    return {
      post: (message) => port1.postMessage(message),
      openDevTools() {
        if (!window.isDestroyed()) {
          showDevTools(true);
        }
      },
      async close() {
        if (!window.isDestroyed()) {
          window.destroy();
        }

        await sandboxSession.clearStorageData();
      },
    };
  };
}
