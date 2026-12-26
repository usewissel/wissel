import { app, ipcMain } from 'electron';

import type { Matching } from '../matching';
import type { Picker } from '../picker';
import type { Plugins } from '../plugins';
import type { Runtime } from '../runtime';
import { hostWebContents, isHostFrame } from '../window';

import { handleCall } from './calls';
import { pluginDialogs } from './dialogs';
import { handleLinkCalls } from './links';
import { createMirror } from './mirror';
import { handlePickerCalls, mirrorPickers } from './pickers';
import { handlePluginCalls, mirrorPlugins } from './plugins';
import { handleRunCalls, mirrorRuns } from './runs';

/**
 * Registers the calls of the host interface and starts the state it mirrors, whose changes go to the host window
 * alone. Called once, when the app is ready.
 */
export function registerIpc(plugins: Plugins, matching: Matching, runtime: Runtime, picker: Picker): void {
  const mirror = createMirror(
    {
      app: { name: app.getName(), version: app.getVersion() },
      plugins: plugins.list(),
      runs: runtime.runs(),
      pickers: picker.open(),
      remembered: picker.remembered(),
    },
    (change) => hostWebContents()?.send('state:changed', change)
  );

  mirrorPlugins(mirror, plugins);
  mirrorRuns(mirror, runtime);
  mirrorPickers(mirror, picker);
  handleCall(ipcMain, 'state:snapshot', isHostFrame, () => mirror.snapshot());
  handlePluginCalls(ipcMain, isHostFrame, plugins, pluginDialogs);
  handleLinkCalls(ipcMain, isHostFrame, matching);
  handleRunCalls(ipcMain, isHostFrame, runtime, matching);
  handlePickerCalls(ipcMain, isHostFrame, picker);
}
