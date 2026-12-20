import type { IpcMain, WebFrameMain } from 'electron';

import type { Plugins } from '../plugins';

import { handleCall } from './calls';
import type { Mirror } from './mirror';

/** The dialogs in which the user picks a plugin to install; each resolves with the path picked, or `undefined`. */
export interface PluginDialogs {
  chooseArchive(): Promise<string | undefined>;
  chooseFolder(): Promise<string | undefined>;
}

const CANCELLED = { kind: 'cancelled' } as const;

/** Keeps the slice `plugins` of `mirror` in step with `plugins`: every change to them sends the slice whole. */
export function mirrorPlugins(mirror: Mirror, plugins: Pick<Plugins, 'list' | 'onChange'>): void {
  plugins.onChange(() => mirror.set('plugins', plugins.list()));
}

/**
 * Handles the interface's calls about plugins with `plugins`, accepting them from the frames `isHostFrame` accepts.
 * Choosing an archive or a folder opens one of `dialogs`, and a choice the user cancels answers as cancelled.
 */
export function handlePluginCalls(
  ipcMain: Pick<IpcMain, 'handle'>,
  isHostFrame: (frame: WebFrameMain | null) => boolean,
  plugins: Plugins,
  dialogs: PluginDialogs
): void {
  handleCall(ipcMain, 'plugins:choose-archive', isHostFrame, async () => {
    const file = await dialogs.chooseArchive();

    return file === undefined ? CANCELLED : plugins.reviewArchive(file);
  });
  handleCall(ipcMain, 'plugins:choose-folder', isHostFrame, async () => {
    const folder = await dialogs.chooseFolder();

    return folder === undefined ? CANCELLED : plugins.reviewFolder(folder);
  });
  handleCall(ipcMain, 'plugins:review', isHostFrame, ({ id }) => plugins.reviewInstalled(id));
  handleCall(ipcMain, 'plugins:install', isHostFrame, ({ token }) => plugins.install(token));
  handleCall(ipcMain, 'plugins:dismiss', isHostFrame, ({ token }) => plugins.dismiss(token));
  handleCall(ipcMain, 'plugins:set-enabled', isHostFrame, ({ id, enabled }) => plugins.setEnabled(id, enabled));
  handleCall(ipcMain, 'plugins:remove', isHostFrame, ({ id }) => plugins.remove(id));
}
