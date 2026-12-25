import { PAGE_PORT_MESSAGE } from '../shared/sandbox/port';
import type { PagePortMessage } from '../shared/sandbox/port';

import { startSandbox } from './sandbox';

function isPortMessage(data: unknown): data is PagePortMessage {
  return (
    typeof data === 'object' &&
    data !== null &&
    'type' in data &&
    data.type === PAGE_PORT_MESSAGE &&
    'entry' in data &&
    typeof data.entry === 'string'
  );
}

/** Takes the sandbox's port from the preload's message, the first that carries one, and starts the sandbox over it. */
function receivePort(event: MessageEvent): void {
  const port = event.ports.at(0);

  if (event.source !== window || !isPortMessage(event.data) || port === undefined) {
    return;
  }

  window.removeEventListener('message', receivePort);
  void startSandbox(port, event.data.entry, (url) => import(/* @vite-ignore */ url));
}

window.addEventListener('message', receivePort);
