import { join } from 'node:path';
import { app, dialog, protocol } from 'electron';

import { registerIpc } from './ipc';
import { createMatching } from './matching';
import { createPicker } from './picker';
import { loadPlugins } from './plugins';
import { createRuntime, createSandboxOpener, sandboxScheme } from './runtime';
import { createPluginSessions } from './sessions';
import { openDatabase } from './storage';
import {
  createHostWindow,
  guardWebContents,
  hostScheme,
  requestAttention,
  setUpHostSession,
  showHostWindow,
} from './window';

if (!app.isPackaged) {
  app.setPath('userData', join(app.getPath('appData'), 'Wissel Dev'));
}

// The lock belongs to the data folder, so it is taken once the folder is set.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  protocol.registerSchemesAsPrivileged([hostScheme, sandboxScheme]);
  // Chromium resolves a name a page prefetches past every session's proxy and request filter.
  app.commandLine.appendSwitch('blink-settings', 'dnsPrefetchingEnabled=false');
  guardWebContents(app);

  app
    .whenReady()
    .then(async () => {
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

      const sessions = await createPluginSessions({ plugins, languages: app.getPreferredSystemLanguages() });
      const picker = createPicker({
        database,
        plugins,
        image: (plugin, url, signal) => sessions.image(plugin, url, signal),
        attention: requestAttention,
      });
      const runtime = createRuntime({
        plugins,
        openSandbox: createSandboxOpener((id) => plugins.runnable(id)?.files),
        handlers: {
          'http.request': (request, { plugin, signal }) => sessions.request(plugin, request, signal),
          'ui.choose': (request, run) => picker.choose(request, run),
        },
      });

      setUpHostSession({
        icon: (id) => plugins.icon(id),
        reviewIcon: (token) => plugins.reviewIcon(token),
        thumbnail: (token, index) => picker.thumbnail(token, index),
      });
      registerIpc(plugins, createMatching(plugins), runtime, picker);
      createHostWindow();

      app.on('second-instance', () => showHostWindow());
      app.on('activate', () => showHostWindow());
    })
    .catch((error: unknown) => {
      dialog.showErrorBox('Wissel could not start', errorText(error));
      app.exit(1);
    });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

/** The message of `error`, followed by the messages of its causes, one to a line. */
function errorText(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }

  return error.cause === undefined ? error.message : `${error.message}\n${errorText(error.cause)}`;
}
