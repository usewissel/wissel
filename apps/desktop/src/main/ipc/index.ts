import { app, ipcMain } from 'electron';

import { hostWebContents, isHostFrame } from '../window';

import { handleCall } from './calls';
import { createMirror } from './mirror';

/**
 * Registers the calls of the host interface and starts the state it mirrors, whose changes go to the host window
 * alone. Called once, when the app is ready.
 */
export function registerIpc(): void {
  const mirror = createMirror({ app: { name: app.getName(), version: app.getVersion() } }, (change) =>
    hostWebContents()?.send('state:changed', change)
  );

  handleCall(ipcMain, 'state:snapshot', isHostFrame, () => mirror.snapshot());
}
