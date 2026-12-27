import type { IpcMain, WebFrameMain } from 'electron';

import type { Matching } from '../matching';
import type { Runtime } from '../runtime';

import { handleCall } from './calls';
import type { Mirror } from './mirror';

/** Keeps the slice `runs` of `mirror` in step with `runtime`: every change to the runs sends the slice whole. */
export function mirrorRuns(mirror: Mirror, runtime: Pick<Runtime, 'runs' | 'onChange'>): void {
  runtime.onChange(() => mirror.set('runs', runtime.runs()));
}

/**
 * Handles the interface's calls about runs, and about the sandboxes they run in, with `runtime`, accepting them from
 * the frames `isHostFrame` accepts. A link is handed only to a plugin whose match patterns fit it, as `matching` tells;
 * the link is kept nowhere but in the run.
 */
export function handleRunCalls(
  ipcMain: Pick<IpcMain, 'handle'>,
  isHostFrame: (frame: WebFrameMain | null) => boolean,
  runtime: Pick<Runtime, 'start' | 'cancel' | 'dismiss' | 'openDevTools'>,
  matching: Pick<Matching, 'match'>
): void {
  handleCall(ipcMain, 'runs:start', isHostFrame, ({ id, url }) => {
    if (!matching.match(url).includes(id)) {
      throw new Error(`Refused runs:start: the match patterns of ${id} do not fit the link`);
    }

    runtime.start(id, url);
  });
  handleCall(ipcMain, 'runs:cancel', isHostFrame, ({ id }) => runtime.cancel(id));
  handleCall(ipcMain, 'runs:dismiss', isHostFrame, ({ id }) => runtime.dismiss(id));
  handleCall(ipcMain, 'runs:devtools', isHostFrame, ({ id }) => runtime.openDevTools(id));
}
