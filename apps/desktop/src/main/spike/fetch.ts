import { net, session } from 'electron';
import type { Session } from 'electron';

import { installSiteFilter } from './filter';
import { attempt, report } from './report';
import { startServer } from './server';
import type { SpikeServer } from './server';

const SPIKE = 'fetch';

async function receivedReferer(response: Response): Promise<unknown> {
  const body = (await response.json()) as { headers: Record<string, unknown> };

  return body.headers.referer;
}

/** A CDN that checks the Referer against the page that links to it is the common case: cross-origin, full URL. */
async function checkReferer(server: SpikeServer, ses: Session): Promise<void> {
  const page = server.url('archive.test', '/details/item');
  const sameOrigin = server.url('archive.test', '/echo');
  const crossOrigin = server.url('cdn.archive.test', '/echo');

  await attempt(SPIKE, 'referer-header-same-origin', async () => ({
    received: await receivedReferer(await ses.fetch(sameOrigin, { headers: { Referer: page } })),
  }));

  await attempt(SPIKE, 'referer-header-cross-origin', async () => ({
    received: await receivedReferer(await ses.fetch(crossOrigin, { headers: { Referer: page } })),
  }));

  await attempt(SPIKE, 'referer-init-cross-origin', async () => ({
    received: await receivedReferer(await ses.fetch(crossOrigin, { referrer: page })),
  }));

  await attempt(SPIKE, 'referer-init-cross-origin-unsafe-url', async () => ({
    received: await receivedReferer(await ses.fetch(crossOrigin, { referrer: page, referrerPolicy: 'unsafe-url' })),
  }));

  await attempt(SPIKE, 'referer-net-request-cross-origin', () => {
    return new Promise((resolve, reject) => {
      const request = net.request({ url: crossOrigin, session: ses, referrerPolicy: 'unsafe-url' });

      request.setHeader('Referer', page);
      request.on('response', (response) => {
        let body = '';

        response.on('data', (chunk) => {
          body += chunk.toString();
        });
        response.on('end', () => {
          resolve({ received: (JSON.parse(body) as { headers: Record<string, unknown> }).headers.referer });
        });
      });
      request.on('error', reject);
      request.end();
    });
  });

  ses.webRequest.onBeforeSendHeaders({ urls: [`${crossOrigin}*`] }, (details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, Referer: page } });
  });
  await attempt(SPIKE, 'referer-on-before-send-headers-cross-origin', async () => ({
    received: await receivedReferer(await ses.fetch(crossOrigin)),
  }));
  ses.webRequest.onBeforeSendHeaders(null);
}

interface NetResult {
  status: number;
  chain: Array<{ status: number; to: string }>;
  headers: Record<string, string | string[]>;
  body: string;
}

/** `net.request` in the plugin's session, following redirects by hand so that every hop is visible. */
function netRequest(
  ses: Session,
  url: string,
  options: { referer?: string; useSessionCookies?: boolean } = {}
): Promise<NetResult> {
  return new Promise((resolve, reject) => {
    const chain: NetResult['chain'] = [];
    const request = net.request({
      url,
      session: ses,
      redirect: 'manual',
      useSessionCookies: options.useSessionCookies ?? true,
      referrerPolicy: 'unsafe-url',
    });

    if (options.referer) {
      request.setHeader('Referer', options.referer);
    }
    request.on('redirect', (status, _method, redirectUrl) => {
      chain.push({ status, to: redirectUrl });
      request.followRedirect();
    });
    request.on('response', (response) => {
      let body = '';

      response.on('data', (chunk) => {
        body += chunk.toString();
      });
      response.on('end', () => resolve({ status: response.statusCode, chain, headers: response.headers, body }));
    });
    request.on('error', reject);
    request.end();
  });
}

function echoed(result: NetResult): { host: string; headers: Record<string, unknown> } {
  return JSON.parse(result.body) as { host: string; headers: Record<string, unknown> };
}

async function checkNetRequest(server: SpikeServer, ses: Session): Promise<void> {
  const target = server.url('cdn.archive.test', '/echo');
  const start = server.url('archive.test', `/redirect?to=${encodeURIComponent(target)}`);
  const evil = server.url('evil.test', '/echo');
  const evilRequests = (): number => server.requestsTo('evil.test').length;

  await attempt(SPIKE, 'net-request-redirect-chain-with-cookies', async () => {
    const result = await netRequest(ses, start);

    return {
      chain: result.chain,
      status: result.status,
      finalHost: echoed(result).host,
      cookie: echoed(result).headers.cookie,
    };
  });

  await attempt(SPIKE, 'net-request-without-session-cookies', async () => ({
    cookie: echoed(await netRequest(ses, server.url('archive.test', '/echo'), { useSessionCookies: false })).headers
      .cookie,
  }));

  let before = evilRequests();

  await attempt(SPIKE, 'net-request-undeclared', async () => {
    try {
      return { outcome: `status ${(await netRequest(ses, evil)).status}`, reachedEvil: evilRequests() > before };
    } catch (error) {
      return { outcome: String(error), reachedEvil: evilRequests() > before };
    }
  });

  before = evilRequests();
  await attempt(SPIKE, 'net-request-redirect-to-undeclared', async () => {
    try {
      const result = await netRequest(ses, server.url('archive.test', `/redirect?to=${encodeURIComponent(evil)}`));

      return { outcome: `status ${result.status}`, chain: result.chain, reachedEvil: evilRequests() > before };
    } catch (error) {
      return { outcome: String(error), reachedEvil: evilRequests() > before };
    }
  });

  await attempt(SPIKE, 'net-request-set-cookie', async () => {
    const result = await netRequest(ses, server.url('archive.test', '/set-cookie?name=fromnet&value=3'));

    return {
      setCookieHeader: result.headers['set-cookie'],
      stored: (await ses.cookies.get({ name: 'fromnet' })).map((cookie) => `${cookie.name}=${cookie.value}`),
    };
  });
}

export async function fetchExperiment(): Promise<void> {
  const server = await startServer();
  const ses = session.fromPartition('plugin:spike.fetch');

  installSiteFilter(ses, ['archive.test', '*.archive.test']);

  const echo = async (init?: RequestInit, host = 'archive.test'): Promise<Record<string, unknown>> => {
    const response = await ses.fetch(server.url(host, '/echo'), init);
    const body = (await response.json()) as { headers: Record<string, unknown> };

    return body.headers;
  };

  await attempt(SPIKE, 'default-headers', () => echo());

  const custom = {
    'User-Agent': 'SpikeAgent/1.0',
    'Origin': server.url('archive.test', ''),
    'Accept-Language': 'de',
    'X-Custom': 'yes',
    'Authorization': 'Bearer token',
    'Cookie': 'manual=1',
  };

  for (const [name, value] of Object.entries(custom)) {
    await attempt(SPIKE, `header-${name}`, async () => ({
      sent: value,
      received: (await echo({ headers: { [name]: value } }))[name.toLowerCase()],
    }));
  }

  await checkReferer(server, ses);

  await ses.cookies.set({ url: server.url('archive.test', '/'), name: 'sid', value: 'secret', httpOnly: true });
  await ses.cookies.set({ url: server.url('archive.test', '/'), domain: '.archive.test', name: 'wide', value: '1' });

  for (const credentials of [undefined, 'include', 'same-origin', 'omit'] as const) {
    await attempt(SPIKE, `session-cookie-credentials-${credentials ?? 'default'}`, async () => ({
      cookie: (await echo(credentials ? { credentials } : undefined)).cookie,
    }));
  }

  await attempt(SPIKE, 'domain-cookie-on-subdomain', async () => ({
    cookie: (await echo(undefined, 'cdn.archive.test')).cookie,
  }));

  await attempt(SPIKE, 'manual-cookie-with-session-cookies', async () => ({
    cookie: (await echo({ headers: { Cookie: 'manual=1' } })).cookie,
  }));

  await attempt(SPIKE, 'set-cookie-in-response', async () => {
    const response = await ses.fetch(server.url('archive.test', '/set-cookie?name=fresh&value=2'));

    return {
      get: response.headers.get('set-cookie'),
      getSetCookie: response.headers.getSetCookie(),
      headerNames: [...response.headers.keys()],
    };
  });

  await checkNetRequest(server, ses);

  await attempt(SPIKE, 'set-cookie-stored-in-session', async () => ({
    stored: (await ses.cookies.get({ name: 'fresh' })).map((cookie) => `${cookie.name}=${cookie.value}`),
  }));

  await attempt(SPIKE, 'redirect-manual', async () => {
    const target = server.url('cdn.archive.test', '/echo');
    const response = await ses.fetch(server.url('archive.test', `/redirect?to=${encodeURIComponent(target)}`), {
      redirect: 'manual',
    });

    return { status: response.status, type: response.type, location: response.headers.get('location') };
  });

  await attempt(SPIKE, 'redirect-follow-reports-final-url', async () => {
    const target = server.url('cdn.archive.test', '/echo');
    const response = await ses.fetch(server.url('archive.test', `/redirect?to=${encodeURIComponent(target)}`));

    return { status: response.status, url: response.url, redirected: response.redirected };
  });

  ses.setUserAgent('WisselSpike/1.0');
  await attempt(SPIKE, 'session-user-agent', async () => ({
    implicit: (await echo())['user-agent'],
    explicit: (await echo({ headers: { 'User-Agent': 'SpikeAgent/1.0' } }))['user-agent'],
  }));

  report(SPIKE, 'server-saw-requests', true, server.requests.length);
  await server.close();
}
