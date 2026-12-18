import { execFile } from 'node:child_process';
import { mkdir, open, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app, session } from 'electron';

import { installSiteFilter } from './filter';
import { attempt, report } from './report';
import { startServer } from './server';
import { downloadViaSession } from './session-download';

const SPIKE = 'download';
const run = promisify(execFile);

async function quarantineOf(file: string): Promise<string | null> {
  try {
    const { stdout } = await run('xattr', ['-p', 'com.apple.quarantine', file]);

    return stdout.trim();
  } catch {
    return null;
  }
}

async function setQuarantine(file: string): Promise<void> {
  const timestamp = Math.floor(Date.now() / 1000).toString(16);

  await run('xattr', ['-w', 'com.apple.quarantine', `0081;${timestamp};Wissel;`, file]);
}

export async function downloadExperiment(): Promise<void> {
  const server = await startServer();
  const ses = session.fromPartition('plugin:spike.download');
  const log = installSiteFilter(ses, ['archive.test', '*.archive.test']);
  const dir = join(app.getPath('userData'), 'downloads');

  await mkdir(dir, { recursive: true });
  await ses.cookies.set({ url: server.url('archive.test', '/'), name: 'sid', value: 'secret' });

  const withHeaderUrl = server.url('archive.test', '/file?mb=5&require=x-token:abc');
  const withHeaderFile = join(dir, 'download-url.bin');
  const withHeader = await downloadViaSession(ses, withHeaderUrl, withHeaderFile, { headers: { 'X-Token': 'abc' } });
  const arrived = server.requestsTo('archive.test').at(-1)?.headers;

  report(SPIKE, 'download-url-with-header-and-cookie', withHeader.state === 'completed', {
    ...withHeader,
    token: arrived?.['x-token'],
    cookie: arrived?.cookie,
    userAgent: arrived?.['user-agent'],
    filterSaw: log.find((entry) => entry.url === withHeaderUrl),
  });
  report(SPIKE, 'download-url-quarantine', true, { quarantine: await quarantineOf(withHeaderFile) });

  const forbidden = await downloadViaSession(
    ses,
    server.url('archive.test', '/file?mb=1&require=x-token:abc'),
    join(dir, 'forbidden.bin'),
    { timeoutMs: 3000 }
  );

  report(SPIKE, 'download-url-http-403', forbidden.state !== 'completed', forbidden);

  const cancelledFile = join(dir, 'cancelled.bin');
  const cancelled = await downloadViaSession(ses, server.url('archive.test', '/file?mb=20&slow=1'), cancelledFile, {
    cancelOnProgress: true,
  });

  report(SPIKE, 'download-url-cancel', cancelled.state === 'cancelled', {
    ...cancelled,
    filesLeft: await readdir(dir),
  });

  const speedUrl = server.url('archive.test', '/file?mb=50');
  const speed = await downloadViaSession(ses, speedUrl, join(dir, 'speed-download-url.bin'));

  report(SPIKE, 'download-url-50mb', speed.state === 'completed', speed);

  await attempt(SPIKE, 'fetch-stream-50mb', async () => {
    const file = join(dir, 'speed-fetch.bin');
    const started = performance.now();
    const response = await ses.fetch(speedUrl);
    const reader = response.body?.getReader();
    const handle = await open(file, 'w');
    let received = 0;
    let chunks = 0;

    if (!reader) {
      throw new Error('response has no body');
    }

    for (;;) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }
      received += value.length;
      chunks++;
      await handle.write(value);
    }
    await handle.close();

    const quarantineBefore = await quarantineOf(file);

    await setQuarantine(file);

    return {
      ms: Math.round(performance.now() - started),
      received,
      chunks,
      size: (await stat(file)).size,
      quarantineBefore,
      quarantineAfterXattr: await quarantineOf(file),
    };
  });

  await attempt(SPIKE, 'files-write-then-quarantine', async () => {
    const file = join(dir, 'meta.json');

    await writeFile(file, JSON.stringify({ title: 'spike' }));
    await setQuarantine(file);

    return { quarantine: await quarantineOf(file) };
  });

  await server.close();
}
