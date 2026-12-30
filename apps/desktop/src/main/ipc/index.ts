import { app, ipcMain } from 'electron';

import type { Downloads } from '../downloads';
import type { Matching } from '../matching';
import type { Picker } from '../picker';
import type { Plugins } from '../plugins';
import type { Runtime } from '../runtime';
import type { Settings } from '../settings';
import type { SignIn } from '../signin';
import { hostWebContents, hostWindowFocused, isHostFrame, showHostWindow, showNotification } from '../window';

import { handleCall } from './calls';
import { pluginDialogs } from './dialogs';
import {
  changeDownloadsPanel,
  handleDownloadCalls,
  handleDownloadsPanelCalls,
  mirrorDownloads,
  notifyWhenEmptied,
} from './downloads';
import { handleLinkCalls } from './links';
import { createMirror } from './mirror';
import { handlePickerCalls, mirrorPickers } from './pickers';
import { handlePluginCalls, mirrorPlugins } from './plugins';
import { revealFile } from './reveal';
import { handleRunCalls, mirrorRuns } from './runs';
import { handleSettingsCalls } from './settings';
import { handleSignInCalls, mirrorSignIns } from './signin';

/** The modules of the main process whose state the interface mirrors and whose calls it makes. */
interface IpcModules {
  plugins: Plugins;
  matching: Matching;
  runtime: Runtime;
  picker: Picker;
  downloads: Downloads;
  settings: Settings;
  signIn: SignIn;
}

/**
 * Registers the calls of the host interface and starts the state it mirrors, whose changes go to the host window
 * alone, and the notification of an emptied download queue. Called once, when the app is ready.
 */
export function registerIpc({ plugins, matching, runtime, picker, downloads, settings, signIn }: IpcModules): void {
  const counts = downloads.counts();
  const mirror = createMirror(
    {
      app: { name: app.getName(), version: app.getVersion() },
      plugins: plugins.list(),
      runs: runtime.runs(),
      pickers: picker.open(),
      remembered: picker.remembered(),
      signIns: signIn.requests(),
      queue: { count: counts.queue, changes: 0 },
      transfers: downloads.transfers(),
      history: { count: counts.history, retryable: downloads.retryable(), changes: 0 },
      downloadsPanel: { open: false, height: null },
    },
    (change) => hostWebContents()?.send('state:changed', change)
  );

  mirrorPlugins(mirror, plugins);
  mirrorRuns(mirror, runtime);
  mirrorPickers(mirror, picker);
  mirrorSignIns(mirror, signIn);
  mirrorDownloads(mirror, downloads);
  notifyWhenEmptied(downloads, {
    focused: hostWindowFocused,
    show: showNotification,
    open() {
      showHostWindow();
      changeDownloadsPanel(mirror, { open: true });
    },
  });
  handleCall(ipcMain, 'state:snapshot', isHostFrame, () => mirror.snapshot());
  handlePluginCalls(ipcMain, isHostFrame, { plugins, signIn }, pluginDialogs);
  handleLinkCalls(ipcMain, isHostFrame, matching);
  handleRunCalls(ipcMain, isHostFrame, runtime, matching);
  handlePickerCalls(ipcMain, isHostFrame, picker);
  handleDownloadCalls(ipcMain, isHostFrame, downloads, revealFile);
  handleDownloadsPanelCalls(ipcMain, isHostFrame, mirror);
  handleSettingsCalls(ipcMain, isHostFrame, settings);
  handleSignInCalls(ipcMain, isHostFrame, signIn);
}
