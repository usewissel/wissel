import type { IpcMain, WebFrameMain } from 'electron';

import type { SignIn } from '../signin';

import { handleCall } from './calls';
import type { Mirror } from './mirror';

/** Keeps the slice `signIns` of `mirror` in step with `signIn`: every change to the requests sends the slice whole. */
export function mirrorSignIns(mirror: Mirror, signIn: Pick<SignIn, 'requests' | 'onChange'>): void {
  signIn.onChange(() => mirror.set('signIns', signIn.requests()));
}

/**
 * Handles the interface's calls about signing plugins in to sites and out of them with `signIn`, accepting them from
 * the frames `isHostFrame` accepts.
 */
export function handleSignInCalls(
  ipcMain: Pick<IpcMain, 'handle'>,
  isHostFrame: (frame: WebFrameMain | null) => boolean,
  signIn: Pick<SignIn, 'open' | 'skip' | 'signOut'>
): void {
  handleCall(ipcMain, 'sign-in:open', isHostFrame, ({ id, page }) => signIn.open(id, page));
  handleCall(ipcMain, 'sign-in:skip', isHostFrame, ({ token }) => signIn.skip(token));
  handleCall(ipcMain, 'sign-in:sign-out', isHostFrame, ({ id }) => signIn.signOut(id));
}
