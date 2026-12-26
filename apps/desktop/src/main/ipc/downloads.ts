import type { IpcMain, WebFrameMain } from 'electron';

import type { Downloads } from '../downloads';

import { handleCall } from './calls';
import type { Mirror } from './mirror';

/** The items a page of the history holds. */
const HISTORY_PAGE = 50;

/**
 * Keeps the slices `downloads`, `transfers` and `history` of `mirror` in step with `downloads`: a change to the queue
 * sends its items whole, a change to the progress of those downloading sends it whole, and a change to the history
 * counts one more in `history`.
 */
export function mirrorDownloads(mirror: Mirror, downloads: Pick<Downloads, 'queue' | 'transfers' | 'onChange'>): void {
  let history = 0;

  downloads.onChange((part) => {
    if (part === 'queue') {
      mirror.set('downloads', downloads.queue());
    }

    if (part === 'transfers') {
      mirror.set('transfers', downloads.transfers());
    }

    if (part === 'history') {
      history += 1;
      mirror.set('history', history);
    }
  });
}

/**
 * Handles the interface's calls about downloads with `downloads`, accepting them from the frames `isHostFrame` accepts.
 * A saved file is shown with `reveal`, which tells whether the file was still there; an item that did not finish has
 * none, and a call to show it is refused.
 */
export function handleDownloadCalls(
  ipcMain: Pick<IpcMain, 'handle'>,
  isHostFrame: (frame: WebFrameMain | null) => boolean,
  downloads: Pick<Downloads, 'history' | 'cancel' | 'retry' | 'file'>,
  reveal: (file: string) => Promise<boolean>
): void {
  handleCall(ipcMain, 'downloads:history', isHostFrame, ({ before }) => downloads.history(before, HISTORY_PAGE));
  handleCall(ipcMain, 'downloads:cancel', isHostFrame, ({ id }) => downloads.cancel(id));
  handleCall(ipcMain, 'downloads:retry', isHostFrame, ({ id }) => downloads.retry(id));
  handleCall(ipcMain, 'downloads:reveal', isHostFrame, async ({ id }) => {
    const file = downloads.file(id);

    if (file === undefined) {
      throw new Error(`Refused downloads:reveal: the download item ${id} has no saved file`);
    }

    return (await reveal(file)) ? 'shown' : 'missing';
  });
}
