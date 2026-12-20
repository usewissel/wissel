import { join } from 'node:path';
import { app, BrowserWindow, protocol } from 'electron';

import { registerIpc } from './ipc';
import { openDatabase } from './storage';
import { createHostWindow, hostScheme, setUpHostSession } from './window';

if (!app.isPackaged) {
  app.setPath('userData', join(app.getPath('appData'), 'Wissel Dev'));
}

protocol.registerSchemesAsPrivileged([hostScheme]);

app.whenReady().then(() => {
  const database = openDatabase(join(app.getPath('userData'), 'wissel.db'));

  app.on('will-quit', () => database.close());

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
