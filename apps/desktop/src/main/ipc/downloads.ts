import type { IpcMain, WebFrameMain } from 'electron';

import { DOWNLOADS_PAGE } from '../../shared/ipc/downloads';
import type { DownloadsPanelChange } from '../../shared/ipc/downloads';
import type { Downloads, DownloadsPart } from '../downloads';

import { handleCall } from './calls';
import type { Mirror } from './mirror';

/** How often, at most, the slices of the downloads are sent, in milliseconds. */
const SEND_INTERVAL = 100;

/**
 * Keeps the slices `queue`, `transfers` and `history` of `mirror` in step with `downloads`, sending them together at
 * most every 100 ms, as they are then: a change to the queue or to the history sends its count with one more change
 * counted, a change to the progress of the items downloading sends it whole, and a change to which items may be
 * retried sends the history with what it counts of them and no change counted.
 */
export function mirrorDownloads(
  mirror: Mirror,
  downloads: Pick<Downloads, 'counts' | 'transfers' | 'retryable' | 'onChange'>
): void {
  const changed = new Set<DownloadsPart>();
  let queueChanges = 0;
  let historyChanges = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function send(): void {
    const counts = downloads.counts();

    timer = undefined;

    if (changed.has('queue')) {
      queueChanges += 1;
      mirror.set('queue', { count: counts.queue, changes: queueChanges });
    }

    if (changed.has('transfers')) {
      mirror.set('transfers', downloads.transfers());
    }

    if (changed.has('history')) {
      historyChanges += 1;
    }

    if (changed.has('history') || changed.has('retryable')) {
      mirror.set('history', { count: counts.history, retryable: downloads.retryable(), changes: historyChanges });
    }

    changed.clear();
  }

  downloads.onChange((part) => {
    changed.add(part);
    timer ??= setTimeout(send, SEND_INTERVAL);
  });
}

/** Changes the downloads panel that the slice `downloadsPanel` of `mirror` keeps as `change` says, keeping the rest. */
export function changeDownloadsPanel(mirror: Mirror, { open, height }: DownloadsPanelChange): void {
  const panel = mirror.snapshot().downloadsPanel.value;

  mirror.set('downloadsPanel', { open: open ?? panel.open, height: height ?? panel.height });
}

/**
 * Handles the interface's call that opens, closes or resizes the downloads panel the slice `downloadsPanel` of `mirror`
 * keeps, accepting it from the frames `isHostFrame` accepts.
 */
export function handleDownloadsPanelCalls(
  ipcMain: Pick<IpcMain, 'handle'>,
  isHostFrame: (frame: WebFrameMain | null) => boolean,
  mirror: Mirror
): void {
  handleCall(ipcMain, 'downloads:panel', isHostFrame, (change) => changeDownloadsPanel(mirror, change));
}

/** What the notification of an emptied queue needs of the system and of the host window. */
export interface EmptiedNotice {
  /** Whether the host window is open and has the focus. */
  focused: () => boolean;
  /** Shows the system's notification of `title` and `body`, which calls `onClick` once clicked. */
  show: (title: string, body: string, onClick: () => void) => void;
  /** Brings the host window to the front, opening it if it is closed, with the downloads panel open. */
  open: () => void;
}

/**
 * Tells the user in a notification of the system, once the queue of `downloads` is empty while the host window does not
 * have the focus, how many of the items that ended since it was last empty were saved and how many not; a click on it
 * brings the window to the front with the downloads panel open. Nothing when none was saved or failed, as when every
 * item was cancelled.
 */
export function notifyWhenEmptied(downloads: Pick<Downloads, 'onEmptied'>, notice: EmptiedNotice): void {
  downloads.onEmptied(({ finished, failed }) => {
    if (finished + failed === 0 || notice.focused()) {
      return;
    }

    const saved = `Saved: ${finished.toLocaleString('en-US')}.`;

    notice.show(
      'Downloads are over',
      failed > 0 ? `${saved} Not saved: ${failed.toLocaleString('en-US')}.` : saved,
      () => notice.open()
    );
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
  downloads: Pick<Downloads, 'queue' | 'history' | 'cancel' | 'cancelAll' | 'retry' | 'retryAll' | 'file'>,
  reveal: (file: string) => Promise<boolean>
): void {
  handleCall(ipcMain, 'downloads:queue', isHostFrame, ({ page }) =>
    downloads.queue(page * DOWNLOADS_PAGE, DOWNLOADS_PAGE)
  );
  handleCall(ipcMain, 'downloads:history', isHostFrame, ({ page }) =>
    downloads.history(page * DOWNLOADS_PAGE, DOWNLOADS_PAGE)
  );
  handleCall(ipcMain, 'downloads:cancel', isHostFrame, ({ id }) => downloads.cancel(id));
  handleCall(ipcMain, 'downloads:cancel-all', isHostFrame, () => downloads.cancelAll());
  handleCall(ipcMain, 'downloads:retry', isHostFrame, ({ id }) => downloads.retry(id));
  handleCall(ipcMain, 'downloads:retry-all', isHostFrame, () => downloads.retryAll());
  handleCall(ipcMain, 'downloads:reveal', isHostFrame, async ({ id }) => {
    const file = downloads.file(id);

    if (file === undefined) {
      throw new Error(`Refused downloads:reveal: the download item ${id} has no saved file`);
    }

    return (await reveal(file)) ? 'shown' : 'missing';
  });
}
