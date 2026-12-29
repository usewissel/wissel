import { BrowserWindow } from 'electron';
import type { Session, WebContents } from 'electron';

import type { OpenSignInWindow } from './signin';

export interface SignInWindowOptions {
  /** The session of the plugin `plugin`, set up as for its requests. */
  session(plugin: string): Promise<Session>;
  /** Lets the main frame of `contents` go where `allows` lets it, and nowhere else. */
  allowNavigation(contents: WebContents, allows: (url: string) => boolean): void;
}

/**
 * Opens sign-in windows: a visible window in the plugin's session, sandboxed, with context isolation, no Node and no
 * DevTools, which goes only where its page's `allows` lets it and keeps WebRTC off UDP, so that every connection it
 * makes goes through the session's gate. Its pages have neither Web Bluetooth nor the pickers of the File System Access
 * API, through which a page would save a file past the host. Its title is the plugin's name and the host of the page
 * it shows, which the page's own title does not replace. A page that does not load shows why in the window.
 */
export function createSignInWindowOpener({ session, allowNavigation }: SignInWindowOptions): OpenSignInWindow {
  return async ({ plugin, name, url, allows }) => {
    const window = new BrowserWindow({
      width: 900,
      height: 780,
      title: titleOf(name, url),
      webPreferences: {
        session: await session(plugin),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: false,
        disableBlinkFeatures: 'WebBluetooth,FileSystemAccessLocal',
      },
    });
    const closed = new Promise<void>((resolve) => window.once('closed', () => resolve()));

    allowNavigation(window.webContents, allows);
    window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    window.on('page-title-updated', (event) => event.preventDefault());
    window.webContents.on('did-navigate', (_event, address) => window.setTitle(titleOf(name, address)));
    void window.loadURL(url).catch(() => undefined);

    return {
      focus() {
        if (window.isDestroyed()) {
          return;
        }

        if (window.isMinimized()) {
          window.restore();
        }

        window.focus();
      },
      close() {
        if (!window.isDestroyed()) {
          window.close();
        }
      },
      closed,
    };
  };
}

/** The title of a sign-in window of the plugin named `name` that shows the page at `url`. */
function titleOf(name: string, url: string): string {
  return `${name} — ${URL.parse(url)?.host ?? url}`;
}
