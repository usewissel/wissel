import type { IpcMain, WebFrameMain } from 'electron';

import type { Matching } from '../matching';

import { handleCall } from './calls';

/**
 * Handles the interface's calls about links with `matching`, accepting them from the frames `isHostFrame` accepts. A
 * link is matched and answered, and kept nowhere.
 */
export function handleLinkCalls(
  ipcMain: Pick<IpcMain, 'handle'>,
  isHostFrame: (frame: WebFrameMain | null) => boolean,
  matching: Matching
): void {
  handleCall(ipcMain, 'links:match', isHostFrame, ({ url }) => ({ plugins: matching.match(url) }));
}
