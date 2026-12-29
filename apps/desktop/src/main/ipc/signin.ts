import type { IpcMain, WebFrameMain } from 'electron';

import type { SignIn } from '../signin';

import { handleCall } from './calls';

/**
 * Handles the interface's calls about signing plugins in to sites and out of them with `signIn`, accepting them from
 * the frames `isHostFrame` accepts.
 */
export function handleSignInCalls(
  ipcMain: Pick<IpcMain, 'handle'>,
  isHostFrame: (frame: WebFrameMain | null) => boolean,
  signIn: Pick<SignIn, 'open' | 'signOut'>
): void {
  handleCall(ipcMain, 'sign-in:open', isHostFrame, ({ id, page }) => signIn.open(id, page));
  handleCall(ipcMain, 'sign-in:sign-out', isHostFrame, ({ id }) => signIn.signOut(id));
}
