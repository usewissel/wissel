import { ipcRenderer } from 'electron';

ipcRenderer.once('wissel:port', (event) => {
  window.postMessage({ type: 'wissel:port' }, '*', event.ports);
});
