import { app, ipcMain } from 'electron';

import type { Matching } from '../matching';
import type { Plugins } from '../plugins';
import { hostWebContents, isHostFrame } from '../window';

import { handleCall } from './calls';
import { pluginDialogs } from './dialogs';
import { handleLinkCalls } from './links';
import { createMirror } from './mirror';
import { handlePluginCalls, mirrorPlugins } from './plugins';

/**
 * Registers the calls of the host interface and starts the state it mirrors, whose changes go to the host window
 * alone. Called once, when the app is ready.
 */
export function registerIpc(plugins: Plugins, matching: Matching): void {
  const mirror = createMirror(
    { app: { name: app.getName(), version: app.getVersion() }, plugins: plugins.list() },
    (change) => hostWebContents()?.send('state:changed', change)
  );

  mirrorPlugins(mirror, plugins);
  handleCall(ipcMain, 'state:snapshot', isHostFrame, () => mirror.snapshot());
  handlePluginCalls(ipcMain, isHostFrame, plugins, pluginDialogs);
  handleLinkCalls(ipcMain, isHostFrame, matching);
}
