import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createDownloadFolders } from './files';
import { markQuarantined } from './quarantine';

const run = promisify(execFile);

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wissel-quarantine-'));
});

afterEach(() => rm(folder, { recursive: true, force: true }));

/** The quarantine attribute of `file`. */
async function quarantineOf(file: string): Promise<string> {
  const { stdout } = await run('/usr/bin/xattr', ['-p', 'com.apple.quarantine', file]);

  return stdout.trim();
}

describe.runIf(process.platform === 'darwin')('markQuarantined', () => {
  it("sets macOS's quarantine attribute, with the time and the app the file came through", async () => {
    const file = join(folder, 'film.mp4');

    await writeFile(file, 'film');
    await markQuarantined(file, 'Wissel');

    expect(await quarantineOf(file)).toMatch(/^0081;[0-9a-f]+;Wissel;$/);
  });

  it('marks a download that keeps the mark once saved', async () => {
    const folders = createDownloadFolders({ root: folder, mark: (file) => markQuarantined(file, 'Wissel') });
    const partial = await folders.open(1);

    await partial.append(new TextEncoder().encode('film'));
    await partial.close();

    const saved = await folders.save(1, folders.folderOf('example.archive'), 'film.mp4');

    expect(await quarantineOf(join(folder, 'example.archive', saved))).toMatch(/^0081;[0-9a-f]+;Wissel;$/);
  });
});
