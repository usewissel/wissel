import { Notification } from 'electron';

/** The notification shown last, held so that a click on it still reaches its listener. */
let shown: Notification | undefined;

/**
 * Shows the system's notification of `title` and `body`, which calls `onClick` once clicked; nothing where the system
 * shows none.
 */
export function showNotification(title: string, body: string, onClick: () => void): void {
  if (!Notification.isSupported()) {
    return;
  }

  shown = new Notification({ title, body });
  shown.on('click', onClick);
  shown.show();
}
