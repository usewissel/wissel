import type { App, Session, WebContents } from 'electron';

/** The guard on every web contents of the app, and the one exception it makes. */
export interface WebContentsGuard {
  /**
   * Lets the main frame of `contents` go to the addresses `allows` lets through, whether its page or the server's
   * redirect takes it there, and keeps it from every other.
   */
  allowNavigation(contents: WebContents, allows: (url: string) => boolean): void;
}

/**
 * Guards every web contents of the app from the moment `app` creates it, whatever window it belongs to: it opens no
 * window of its own, it never navigates away from its page unless `allowNavigation` lets it, and its session downloads
 * nothing. Called once, before the first window is created.
 */
export function guardWebContents(app: Pick<App, 'on'>): WebContentsGuard {
  const guardedSessions = new WeakSet<Session>();
  const exceptions = new WeakMap<WebContents, (url: string) => boolean>();

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => {
      if (!exceptions.get(contents)?.(event.url)) {
        event.preventDefault();
      }
    });
    contents.on('will-redirect', (event) => {
      const allows = exceptions.get(contents);

      if (allows && event.isMainFrame && !allows(event.url)) {
        event.preventDefault();
      }
    });

    if (!guardedSessions.has(contents.session)) {
      guardedSessions.add(contents.session);
      contents.session.on('will-download', (event) => event.preventDefault());
    }
  });

  return {
    allowNavigation(contents, allows) {
      exceptions.set(contents, allows);
    },
  };
}
