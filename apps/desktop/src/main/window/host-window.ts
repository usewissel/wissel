import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';
import type { WebContents, WebFrameMain } from 'electron';

import { isInterfaceFrame } from './host-frame';
import { HOST_PAGE_URL } from './host-protocol';

const pageUrl = app.isPackaged ? HOST_PAGE_URL : process.env.ELECTRON_RENDERER_URL || HOST_PAGE_URL;

let currentWindow: BrowserWindow | undefined;

/**
 * Opens the window of the host interface: a sandboxed renderer with context isolation and no Node, which, as every
 * window that `guardWebContents` guards, opens no window of its own and never leaves its page. In development it loads
 * the page from the dev server; packaged, it has no DevTools.
 */
export function createHostWindow(): void {
  const hostWindow = new BrowserWindow({
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/host.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
    },
  });

  currentWindow = hostWindow;
  hostWindow.on('closed', () => {
    currentWindow = undefined;
  });

  hostWindow.loadURL(pageUrl);
}

/** Brings the host window to the front, restoring it if it is minimized, or opens it if it is closed. */
export function showHostWindow(): void {
  if (!currentWindow) {
    createHostWindow();
    return;
  }

  if (currentWindow.isMinimized()) {
    currentWindow.restore();
  }

  currentWindow.focus();
}

/** Whether `frame` is the host interface in the host window open now. */
export function isHostFrame(frame: WebFrameMain | null): boolean {
  return isInterfaceFrame(frame, currentWindow?.webContents, pageUrl);
}

/** Whether the host window is open and has the focus. */
export function hostWindowFocused(): boolean {
  return currentWindow?.isFocused() ?? false;
}

/** The web contents of the host window, while it is open. */
export function hostWebContents(): WebContents | undefined {
  return currentWindow?.webContents;
}

/**
 * Draws the user's attention to the app without taking the focus: on macOS the Dock icon bounces once, unless the app
 * is the active one.
 */
export function requestAttention(): void {
  app.dock?.bounce('informational');
}
