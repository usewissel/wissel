import { watch } from 'node:fs';

const PAUSE_MS = 300;

/**
 * Watches `folder` and everything in it, and calls `onChange` once its changes have paused for a moment, and once
 * more if watching fails, as it may when the folder goes away; watching stops then. `onChange` is not waited for, and
 * must not reject. Returns the function that stops watching, or `undefined` if the folder cannot be watched, as when
 * it is not there.
 */
export function watchFolder(folder: string, onChange: () => Promise<void>): (() => void) | undefined {
  let timer: NodeJS.Timeout | undefined;
  let watcher: ReturnType<typeof watch>;

  try {
    watcher = watch(folder, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => void onChange(), PAUSE_MS);
    });
  } catch {
    return undefined;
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
