import { join } from 'node:path';
import { protocol, session } from 'electron';

import { HOST_SCHEME, serveHostFile } from './host-protocol';

/**
 * Serves the built interface over the host protocol, and refuses every permission the host interface's session is
 * asked for or checked against. Called once, when the app is ready.
 */
export function setUpHostSession(): void {
  const root = join(import.meta.dirname, '../renderer');

  protocol.handle(HOST_SCHEME, (request) => serveHostFile(root, request.url));
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
}
