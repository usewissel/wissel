import type { IpcMain, WebFrameMain } from 'electron';

import type { Settings } from '../settings';

import { handleCall } from './calls';

/**
 * Handles the interface's calls about the settings of plugins with `settings`, accepting them from the frames
 * `isHostFrame` accepts.
 */
export function handleSettingsCalls(
  ipcMain: Pick<IpcMain, 'handle'>,
  isHostFrame: (frame: WebFrameMain | null) => boolean,
  settings: Pick<Settings, 'form' | 'set' | 'reset'>
): void {
  handleCall(ipcMain, 'settings:form', isHostFrame, ({ id }) => settings.form(id) ?? null);
  handleCall(ipcMain, 'settings:set', isHostFrame, ({ id, key, value }) => settings.set(id, key, value));
  handleCall(ipcMain, 'settings:reset', isHostFrame, ({ id }) => settings.reset(id));
}
