import { app, BrowserWindow, dialog } from 'electron';
import type { MessageBoxOptions } from 'electron';

import { hostWebContents } from './host-window';
import type { UnfinishedDownloads } from './quit';

/**
 * Asks the user, in a dialog over the host window while it is open, whether to quit with downloads not over, telling
 * how many there are, and resolves with whether to quit. The app comes to the front first, since the user may have
 * quit it from the Dock while another app was in front.
 */
export async function askToQuit({ downloading, waiting }: UnfinishedDownloads): Promise<boolean> {
  const options: MessageBoxOptions = {
    type: 'warning',
    message: `Downloads are not over. Quit ${app.getName()}?`,
    detail:
      `Downloading: ${downloading.toLocaleString('en-US')}. Waiting: ${waiting.toLocaleString('en-US')}. ` +
      'Quitting stops them; Retry all in Downloads queues them again.',
    buttons: ["Don't Quit", 'Quit'],
    defaultId: 0,
    cancelId: 0,
  };
  const contents = hostWebContents();
  const window = contents && BrowserWindow.fromWebContents(contents);

  app.focus({ steal: true });

  const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);

  return response === 1;
}
