import { BrowserWindow, dialog } from 'electron';
import type { OpenDialogOptions } from 'electron';

import { hostWebContents } from '../window';

import type { PluginDialogs } from './plugins';

/** The dialogs of the main process in which the user picks a plugin, each over the host window while it is open. */
export const pluginDialogs: PluginDialogs = {
  chooseArchive: () =>
    choose({ properties: ['openFile'], filters: [{ name: 'Wissel plugins', extensions: ['wissel'] }] }),
  chooseFolder: () => choose({ properties: ['openDirectory'] }),
};

async function choose(options: OpenDialogOptions): Promise<string | undefined> {
  const contents = hostWebContents();
  const window = contents && BrowserWindow.fromWebContents(contents);
  const { canceled, filePaths } = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);

  return canceled ? undefined : filePaths[0];
}
