import { ipcRenderer } from 'electron';

import { PAGE_PORT_MESSAGE, SANDBOX_PORT_CHANNEL } from '../shared/sandbox/port';
import type { PagePortMessage, SandboxStart } from '../shared/sandbox/port';

ipcRenderer.once(SANDBOX_PORT_CHANNEL, (event, start: SandboxStart) => {
  const message: PagePortMessage = { type: PAGE_PORT_MESSAGE, entry: start.entry };

  window.postMessage(message, window.location.origin, event.ports);
});
