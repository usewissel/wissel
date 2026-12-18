import type { DownloadItem, Event, Session } from 'electron';

export interface DownloadOutcome {
  willDownloadFired: boolean;
  state: string;
  receivedBytes?: number;
  totalBytes?: number;
  progressEvents?: number;
  ms: number;
}

/**
 * Downloads `url` through `ses.downloadURL` into `savePath`. Resolves with the item's final state, or with
 * `state: 'timeout'` when no download of `url` finished within `timeoutMs`.
 */
export function downloadViaSession(
  ses: Session,
  url: string,
  savePath: string,
  options: { headers?: Record<string, string>; cancelOnProgress?: boolean; timeoutMs?: number } = {}
): Promise<DownloadOutcome> {
  return new Promise((resolve) => {
    const started = performance.now();
    const elapsed = (): number => Math.round(performance.now() - started);
    let fired = false;
    let progressEvents = 0;

    const onWillDownload = (_event: Event, item: DownloadItem): void => {
      if (item.getURL() !== url) {
        return;
      }

      fired = true;
      ses.off('will-download', onWillDownload);
      // Without a save path set synchronously here, Electron asks the user with a save dialog.
      item.setSavePath(savePath);
      item.on('updated', () => {
        progressEvents++;
        if (options.cancelOnProgress && item.getReceivedBytes() > 0) {
          item.cancel();
        }
      });
      item.once('done', (_doneEvent, state) => {
        clearTimeout(timer);
        resolve({
          willDownloadFired: true,
          state,
          receivedBytes: item.getReceivedBytes(),
          totalBytes: item.getTotalBytes(),
          progressEvents,
          ms: elapsed(),
        });
      });
    };

    const timer = setTimeout(() => {
      ses.off('will-download', onWillDownload);
      resolve({ willDownloadFired: fired, state: 'timeout', ms: elapsed() });
    }, options.timeoutMs ?? 15_000);

    ses.on('will-download', onWillDownload);
    ses.downloadURL(url, options.headers ? { headers: options.headers } : undefined);
  });
}
