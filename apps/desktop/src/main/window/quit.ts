import type { App, PowerMonitor } from 'electron';

/** How long after the system says it is shutting down a quit is taken as part of it, in milliseconds. */
const SHUTDOWN_WINDOW = 60_000;

/** The downloads not over yet as the user quits: how many are downloading, and how many wait for their turn. */
export interface UnfinishedDownloads {
  downloading: number;
  waiting: number;
}

export interface QuitGuardOptions {
  app: Pick<App, 'on' | 'quit'>;
  powerMonitor: Pick<PowerMonitor, 'on'>;
  /** The downloads not over yet. */
  unfinished: () => UnfinishedDownloads;
  /** Asks the user whether to quit with `unfinished` downloads not over, and resolves with whether to quit. */
  ask: (unfinished: UnfinishedDownloads) => Promise<boolean>;
}

/**
 * Keeps `app` from quitting while downloads are not over until the user answers `ask` that it is to quit, with one
 * question open at a time: a quit asked for again while it is open waits for its answer. Within a minute after the
 * system says it is shutting down, restarting or logging the user out, the app quits without asking, since the
 * question would hold that up.
 */
export function guardQuit({ app, powerMonitor, unfinished, ask }: QuitGuardOptions): void {
  let confirmed = false;
  let asking = false;
  let shutdownAt: number | undefined;

  powerMonitor.on('shutdown', () => {
    shutdownAt = Date.now();
  });

  app.on('before-quit', (event) => {
    const downloads = unfinished();
    const shuttingDown = shutdownAt !== undefined && Date.now() - shutdownAt < SHUTDOWN_WINDOW;

    if (confirmed || shuttingDown || downloads.downloading + downloads.waiting === 0) {
      return;
    }

    event.preventDefault();

    if (asking) {
      return;
    }

    asking = true;
    void ask(downloads).then((quit) => {
      asking = false;

      if (quit) {
        confirmed = true;
        app.quit();
      }
    });
  });
}
