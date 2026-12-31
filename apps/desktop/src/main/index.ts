import { basename, join } from 'node:path';
import { app, dialog, Menu, powerMonitor, protocol } from 'electron';

import { createDownloads, markQuarantined } from './downloads';
import { registerIpc } from './ipc';
import { createMatching } from './matching';
import { createPicker } from './picker';
import { loadPlugins } from './plugins';
import { createPostprocess } from './postprocess';
import { createRuntime, createSandboxOpener, sandboxScheme } from './runtime';
import { createPluginSessions } from './sessions';
import { createPluginStorage, createSettings } from './settings';
import { createSignIn, createSignInWindowOpener } from './signin';
import { openDatabase } from './storage';
import {
  appMenuTemplate,
  askToQuit,
  createHostWindow,
  guardQuit,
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
  const guard = guardWebContents(app);

  app
    .whenReady()
    .then(async () => {
      Menu.setApplicationMenu(
        Menu.buildFromTemplate(appMenuTemplate({ platform: process.platform, packaged: app.isPackaged }))
      );

      const database = openDatabase(join(app.getPath('userData'), 'wissel.db'));
      const plugins = await loadPlugins({
        database,
        folder: join(app.getPath('userData'), 'plugins'),
        appVersion: app.getVersion(),
        languages: app.getPreferredSystemLanguages(),
      });
      const sessions = await createPluginSessions({ plugins, languages: app.getPreferredSystemLanguages() });
      const downloads = createDownloads({
        database,
        plugins,
        // Named as the data folder is, so that the instance holding the lock of its data folder holds the root too.
        root: join(app.getPath('downloads'), basename(app.getPath('userData'))),
        // Windows' Mark of the Web is not set yet.
        mark: process.platform === 'darwin' ? (file) => markQuarantined(file, app.getName()) : () => Promise.resolve(),
        thumbnails: join(app.getPath('userData'), 'thumbnails'),
        stream: (plugin, stream, signal, receive) => sessions.stream(plugin, stream, signal, receive),
        image: (plugin, url, signal) => sessions.image(plugin, url, signal),
        cover: (plugin, url, signal) => sessions.cover(plugin, url, signal),
        postprocess: createPostprocess({
          // Where electron-builder puts it in the packaged app, and npm run build:ffmpeg in development.
          ffmpeg: app.isPackaged
            ? join(process.resourcesPath, 'ffmpeg', 'ffmpeg')
            : join(app.getAppPath(), 'vendor', 'ffmpeg', `${process.platform}-${process.arch}`, 'ffmpeg'),
        }),
      });

      app.on('will-quit', () => {
        downloads.close();
        plugins.close();
        database.close();
      });
      guardQuit({
        app,
        powerMonitor,
        unfinished: () => {
          const downloading = downloads.transfers().length;

          return { downloading, waiting: downloads.counts().queue - downloading };
        },
        ask: askToQuit,
      });

      const picker = createPicker({
        database,
        plugins,
        image: (plugin, url, signal) => sessions.image(plugin, url, signal),
        attention: requestAttention,
      });
      const settings = createSettings({ database, plugins });
      const pluginStorage = createPluginStorage({ database });
      const signIn = createSignIn({
        plugins,
        openWindow: createSignInWindowOpener({
          session: (plugin) => sessions.session(plugin),
          allowNavigation: (contents, allows) => guard.allowNavigation(contents, allows),
        }),
        signOut: (plugin) => sessions.signOut(plugin),
        attention: requestAttention,
        holdsCookies: (plugin) => sessions.holdsCookies(plugin),
      });
      const runtime = createRuntime({
        plugins,
        openSandbox: createSandboxOpener((id) => plugins.runnable(id)?.files),
        handlers: {
          'http.request': (request, { plugin, signal }) => sessions.request(plugin, request, signal),
          'ui.choose': (request, run) => picker.choose(request, run),
          'ui.chooseMany': (request, run) => picker.chooseMany(request, run),
          'downloads.enqueue': (request, { plugin }) =>
            Promise.resolve().then(() => downloads.enqueue(plugin, request)),
          'downloads.downloaded': (keys, { plugin }) =>
            Promise.resolve().then(() => downloads.downloaded(plugin, keys)),
          'downloads.states': (keys, { plugin }) => Promise.resolve().then(() => downloads.states(plugin, keys)),
          'files.write': ({ path, content }, { plugin, signal }) => downloads.write(plugin, path, content, signal),
          'storage.get': (key, { plugin }) => Promise.resolve().then(() => pluginStorage.get(plugin, key)),
          'storage.set': ({ key, value }, { plugin }) =>
            Promise.resolve().then(() => pluginStorage.set(plugin, key, value)),
          'storage.delete': (key, { plugin }) => Promise.resolve().then(() => pluginStorage.delete(plugin, key)),
          'storage.keys': (_args, { plugin }) => Promise.resolve().then(() => pluginStorage.keys(plugin)),
          'settings.get': (_args, { plugin }) => Promise.resolve().then(() => settings.values(plugin)),
          'ui.signIn': (page, run) => signIn.request(page, run),
        },
      });

      setUpHostSession({
        icon: (id) => plugins.icon(id),
        reviewIcon: (token) => plugins.reviewIcon(token),
        thumbnail: (token, index) => picker.thumbnail(token, index),
        downloadThumbnail: (id) => downloads.thumbnail(id),
      });
      registerIpc({ plugins, matching: createMatching(plugins), runtime, picker, downloads, settings, signIn });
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
