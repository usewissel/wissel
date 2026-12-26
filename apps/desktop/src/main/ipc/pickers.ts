import type { IpcMain, WebFrameMain } from 'electron';

import type { Picker } from '../picker';

import { handleCall } from './calls';
import type { Mirror } from './mirror';

/**
 * Keeps the slices `pickers` and `remembered` of `mirror` in step with `picker`: every change to the open pickers or to
 * the remembered answers sends both whole.
 */
export function mirrorPickers(mirror: Mirror, picker: Pick<Picker, 'open' | 'remembered' | 'onChange'>): void {
  picker.onChange(() => {
    mirror.set('pickers', picker.open());
    mirror.set('remembered', picker.remembered());
  });
}

/** Handles the interface's calls about pickers with `picker`, accepting them from the frames `isHostFrame` accepts. */
export function handlePickerCalls(
  ipcMain: Pick<IpcMain, 'handle'>,
  isHostFrame: (frame: WebFrameMain | null) => boolean,
  picker: Pick<Picker, 'answer' | 'forget'>
): void {
  handleCall(ipcMain, 'pickers:answer', isHostFrame, ({ token, answer }) => picker.answer(token, answer));
  handleCall(ipcMain, 'pickers:forget', isHostFrame, ({ id, rememberAs }) => picker.forget(id, rememberAs));
}
