import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Marks `file` as a file from the internet, as a browser marks its downloads: macOS's quarantine attribute, with the
 * time it is set at and `agent`, the app the file came through. Neither a plain write nor `net.request` sets it.
 */
export async function markQuarantined(file: string, agent: string): Promise<void> {
  const time = Math.floor(Date.now() / 1000).toString(16);

  await run('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${time};${agent};`, file]);
}
