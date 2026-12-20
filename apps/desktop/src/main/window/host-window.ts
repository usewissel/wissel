import { BrowserWindow } from 'electron';

import { HOST_PAGE_URL } from './host-protocol';

/**
 * Opens the window of the host interface: a sandboxed renderer with context isolation and no Node, which opens no
 * window of its own and never leaves its page. In development it loads the page from the dev server.
 */
export function createHostWindow(): void {
  const hostWindow = new BrowserWindow({
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });

  hostWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  hostWindow.webContents.on('will-navigate', (event) => event.preventDefault());

  if (process.env.ELECTRON_RENDERER_URL) {
    hostWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    hostWindow.loadURL(HOST_PAGE_URL);
  }
}
