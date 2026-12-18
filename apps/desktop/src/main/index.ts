import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';

import { startSpike } from './spike';

function createWindow(): void {
  const mainWindow = new BrowserWindow();

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }
}

if (process.env.WISSEL_SPIKE) {
  startSpike(process.env.WISSEL_SPIKE);
} else {
  app.whenReady().then(() => {
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
