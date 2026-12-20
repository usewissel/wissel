import { app, BrowserWindow, protocol } from 'electron';

import { registerIpc } from './ipc';
import { createHostWindow, hostScheme, setUpHostSession } from './window';

protocol.registerSchemesAsPrivileged([hostScheme]);

app.whenReady().then(() => {
  setUpHostSession();
  registerIpc();
  createHostWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createHostWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
