import type { IpcMain, WebFrameMain } from 'electron';

import type { CallResult } from '../../shared/ipc/contract';
import type { Plugins, ReviewOutcome } from '../plugins';
import type { SignIn } from '../signin';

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
 * Choosing an archive or a folder opens one of `dialogs`, and a choice the user cancels answers as cancelled. A plugin
 * held for review tells whether the installed plugin it replaces may be signed in to sites, as `signIn` tells, when
 * installing it hands it that plugin's sign-ins.
 */
export function handlePluginCalls(
  ipcMain: Pick<IpcMain, 'handle'>,
  isHostFrame: (frame: WebFrameMain | null) => boolean,
  { plugins, signIn }: { plugins: Plugins; signIn: Pick<SignIn, 'mayBeSignedIn'> },
  dialogs: PluginDialogs
): void {
  /** `outcome` as the interface shows it: a plugin held for review with whether it takes over sign-ins. */
  async function shown(outcome: ReviewOutcome): Promise<CallResult<'plugins:review'>> {
    if (outcome.kind !== 'review') {
      return outcome;
    }

    const { review } = outcome;
    const signedIn = review.replaces?.signIn === true && (await signIn.mayBeSignedIn(review.id));

    return { kind: 'review', review: { ...review, signedIn } };
  }

  handleCall(ipcMain, 'plugins:choose-archive', isHostFrame, async () => {
    const file = await dialogs.chooseArchive();

    return file === undefined ? CANCELLED : shown(await plugins.reviewArchive(file));
  });
  handleCall(ipcMain, 'plugins:choose-folder', isHostFrame, async () => {
    const folder = await dialogs.chooseFolder();

    return folder === undefined ? CANCELLED : shown(await plugins.reviewFolder(folder));
  });
  handleCall(ipcMain, 'plugins:review', isHostFrame, async ({ id }) => shown(await plugins.reviewInstalled(id)));
  handleCall(ipcMain, 'plugins:install', isHostFrame, ({ token }) => plugins.install(token));
  handleCall(ipcMain, 'plugins:dismiss', isHostFrame, ({ token }) => plugins.dismiss(token));
  handleCall(ipcMain, 'plugins:set-enabled', isHostFrame, ({ id, enabled }) => plugins.setEnabled(id, enabled));
  handleCall(ipcMain, 'plugins:remove', isHostFrame, ({ id }) => plugins.remove(id));
}
