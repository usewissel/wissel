import { stat } from 'node:fs/promises';
import { shell } from 'electron';

/** Shows `file` selected in the system's file manager, if it is still there, and resolves with whether it was. */
export async function revealFile(file: string): Promise<boolean> {
  try {
    await stat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }

    throw error;
  }

  shell.showItemInFolder(file);

  return true;
}
