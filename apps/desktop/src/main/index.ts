import { join } from 'node:path';
import { app, BrowserWindow, protocol } from 'electron';

import { registerIpc } from './ipc';
import { loadPlugins } from './plugins';
import { openDatabase } from './storage';
import { createHostWindow, hostScheme, setUpHostSession, showHostWindow } from './window';

if (!app.isPackaged) {
  app.setPath('userData', join(app.getPath('appData'), 'Wissel Dev'));
}

// The lock belongs to the data folder, so it is taken once the folder is set.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  protocol.registerSchemesAsPrivileged([hostScheme]);

  app.whenReady().then(async () => {
    const database = openDatabase(join(app.getPath('userData'), 'wissel.db'));
    const plugins = await loadPlugins({
      database,
      folder: join(app.getPath('userData'), 'plugins'),
      appVersion: app.getVersion(),
      languages: app.getPreferredSystemLanguages(),
    });

    app.on('will-quit', () => {
      plugins.close();
      database.close();
    });

    setUpHostSession(plugins);
    registerIpc(plugins);
    createHostWindow();

    app.on('second-instance', () => showHostWindow());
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
}
