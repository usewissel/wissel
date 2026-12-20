import { watch } from 'node:fs';

const PAUSE_MS = 300;

/**
 * Watches `folder` and everything in it, and calls `onChange` once its changes have paused for a moment, and once
 * more if watching fails, as it may when the folder goes away; watching stops then. Returns the function that stops
 * watching, or `undefined` if there is no folder to watch.
 */
export function watchFolder(folder: string, onChange: () => Promise<void>): (() => void) | undefined {
  let timer: NodeJS.Timeout | undefined;
  let watcher: ReturnType<typeof watch>;

  try {
    watcher = watch(folder, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => void onChange(), PAUSE_MS);
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }

    throw error;
  }

  const stop = (): void => {
    clearTimeout(timer);
    watcher.close();
  };

  watcher.on('error', () => {
    stop();
    void onChange();
  });

  return stop;
}
