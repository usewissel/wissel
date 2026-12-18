import { join } from 'node:path';
import { app, BrowserWindow, session } from 'electron';

import { installSiteFilter } from './filter';
import { report } from './report';
import { startServer } from './server';
import { downloadViaSession } from './session-download';

const SPIKE = 'webrequest';
const SITES = ['archive.test', '*.archive.test'];

async function settle(promise: Promise<unknown>): Promise<string> {
  try {
    const value = await promise;

    return value instanceof Response ? `ok:${value.status}` : `ok:${String(value)}`;
  } catch (error) {
    return `error:${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function webRequestExperiment(): Promise<void> {
  const server = await startServer();
  const ses = session.fromPartition('plugin:spike.webrequest');
  const log = installSiteFilter(ses, SITES);
  const evilRequests = (): number => server.requestsTo('evil.test').length;

  for (const [check, host, expected] of [
    ['main-fetch-declared', 'archive.test', true],
    ['main-fetch-subdomain', 'cdn.archive.test', true],
    ['main-fetch-undeclared', 'evil.test', false],
  ] as const) {
    const url = server.url(host, '/echo');
    const before = server.requestsTo(host).length;
    const outcome = await settle(ses.fetch(url));
    const entry = log.find((candidate) => candidate.url === url);
    const reached = server.requestsTo(host).length > before;

    report(SPIKE, check, entry?.allowed === expected && reached === expected, { outcome, filterSaw: entry, reached });
  }

  const redirectUrl = server.url(
    'archive.test',
    `/redirect?to=${encodeURIComponent(server.url('evil.test', '/echo'))}`
  );
  let before = evilRequests();
  const redirectOutcome = await settle(ses.fetch(redirectUrl));

  report(SPIKE, 'main-fetch-redirect-to-undeclared', evilRequests() === before, {
    outcome: redirectOutcome,
    reachedEvil: evilRequests() > before,
    filterSawEvil: log.filter((entry) => entry.url.includes('evil.test')),
  });

  const page = new BrowserWindow({
    show: false,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true },
  });

  page.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await page.loadURL(server.url('archive.test', '/page'));

  const fetchInPage = (url: string): Promise<string> =>
    page.webContents.executeJavaScript(
      `fetch(${JSON.stringify(url)}, { mode: 'no-cors' }).then((r) => 'ok:' + r.type, (e) => 'error:' + e.message)`
    ) as Promise<string>;

  report(SPIKE, 'page-fetch-subdomain', true, {
    outcome: await fetchInPage(server.url('cdn.archive.test', '/echo')),
  });

  before = evilRequests();
  report(SPIKE, 'page-fetch-undeclared', true, {
    outcome: await fetchInPage(server.url('evil.test', '/echo')),
    reachedEvil: evilRequests() > before,
  });

  before = evilRequests();
  report(SPIKE, 'page-fetch-redirect-to-undeclared', true, {
    outcome: await fetchInPage(redirectUrl),
    reachedEvil: evilRequests() > before,
  });

  before = evilRequests();
  const navigation = await settle(page.loadURL(server.url('evil.test', '/page')));

  report(SPIKE, 'page-navigate-to-undeclared', evilRequests() === before, {
    outcome: navigation,
    reachedEvil: evilRequests() > before,
    url: page.webContents.getURL(),
  });
  page.destroy();

  const dir = join(app.getPath('userData'), 'webrequest-downloads');
  const declaredDownload = server.url('archive.test', '/file?mb=1');
  const declared = await downloadViaSession(ses, declaredDownload, join(dir, 'declared.bin'));

  report(SPIKE, 'download-declared', declared.state === 'completed', {
    ...declared,
    filterSaw: log.find((entry) => entry.url === declaredDownload),
  });

  before = evilRequests();
  const undeclaredDownload = server.url('evil.test', '/file?mb=1');
  const undeclared = await downloadViaSession(ses, undeclaredDownload, join(dir, 'undeclared.bin'), {
    timeoutMs: 3000,
  });

  report(SPIKE, 'download-undeclared', undeclared.state !== 'completed' && evilRequests() === before, {
    ...undeclared,
    reachedEvil: evilRequests() > before,
    filterSaw: log.find((entry) => entry.url === undeclaredDownload),
  });

  report(
    SPIKE,
    'filter-resource-types',
    true,
    log.map((entry) => `${entry.allowed ? 'allow' : 'BLOCK'} ${entry.resourceType} ${new URL(entry.url).host}`)
  );

  await server.close();
}
