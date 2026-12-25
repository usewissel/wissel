import type { App, Session } from 'electron';

/**
 * Guards every web contents of the app from the moment `app` creates it, whatever window it belongs to: it opens no
 * window of its own, it never navigates away from its page, and its session downloads nothing. Called once, before the
 * first window is created.
 */
export function guardWebContents(app: Pick<App, 'on'>): void {
  const guardedSessions = new WeakSet<Session>();

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => event.preventDefault());

    if (!guardedSessions.has(contents.session)) {
      guardedSessions.add(contents.session);
      contents.session.on('will-download', (event) => event.preventDefault());
    }
  });
}
