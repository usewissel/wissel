import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';

import type { HostBridge } from '../shared/ipc/bridge';

const bridge: HostBridge = {
  invoke(channel, args) {
    return ipcRenderer.invoke(channel, args);
  },
  on(channel, listener) {
    const receive = (_event: IpcRendererEvent, payload: Parameters<typeof listener>[0]): void => listener(payload);

    ipcRenderer.on(channel, receive);

    // A block body: `removeListener` returns `ipcRenderer`, which must not cross the bridge into the page.
    return () => {
      ipcRenderer.removeListener(channel, receive);
    };
  },
};

contextBridge.exposeInMainWorld('wissel', bridge);
