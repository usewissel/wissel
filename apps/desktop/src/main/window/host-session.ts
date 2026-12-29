import { join } from 'node:path';
import { session } from 'electron';

import { MEDIA_HOST } from '../../shared/ipc/media';

import { serveMedia } from './host-media';
import type { HostMedia } from './host-media';
import { HOST_SCHEME, serveHostFile } from './host-protocol';

/**
 * Serves the host protocol in the host interface's session alone: the built interface, and the images the host holds
 * from `media`. Refuses every permission the session is asked for or checked against, devices included. Called once,
 * when the app is ready.
 */
export function setUpHostSession(media: HostMedia): void {
  const root = join(import.meta.dirname, '../renderer');
  const { protocol } = session.defaultSession;

  protocol.handle(HOST_SCHEME, (request) =>
    new URL(request.url).host === MEDIA_HOST ? serveMedia(media, request.url) : serveHostFile(root, request.url)
  );
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setDevicePermissionHandler(() => false);
}
