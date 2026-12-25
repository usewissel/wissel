import { isIP } from 'node:net';
import { join } from 'node:path';
import type { HttpRequest } from '@wissel/sdk';
import { app, net, session } from 'electron';
import type { Session } from 'electron';

import type { Plugins } from '../plugins';

import { filterAllows } from './filter';
import { startGate } from './gate';
import type { Gate, ResolvedAddress } from './gate';
import { makeRequest } from './http';
import type { HttpResponse } from './http';
import { pluginPartition } from './partitions';
import { createSessions } from './sessions';
import { acceptLanguages, chromeUserAgent } from './user-agent';

/** A plugin's session, set up for its requests, and the gate every connection of the session goes through. */
interface PluginSession {
  session: Session;
  gate: Gate;
}

/** The sessions of the installed plugins, in which the host makes their requests. */
export interface PluginSessions {
  /** Makes `request` in the session of the plugin `plugin` (`makeRequest`), stopped once `signal` is aborted. */
  request(plugin: string, request: HttpRequest, signal: AbortSignal): Promise<HttpResponse>;
}

export interface PluginSessionsOptions {
  plugins: Pick<Plugins, 'list' | 'runnable' | 'onChange'>;
  /** The user's languages, in order. */
  languages: readonly string[];
}

/**
 * Keeps a session for each installed plugin that makes requests (`createSessions`), on the disk among the app's
 * partitions (`pluginPartition`), with no HTTP cache. A session sends the User-Agent of the Chrome inside Electron and
 * the user's languages, and makes every connection through a gate of its own (`startGate`), which lets through only
 * the sites the plugin may reach at the time, none while it may not run, and resolves names as the session does. The
 * session's filter cancels every request outside those sites as well. The requests of `ctx.http` are made in it with
 * `net.request` (`makeRequest`).
 */
export async function createPluginSessions({ plugins, languages }: PluginSessionsOptions): Promise<PluginSessions> {
  const userAgent = chromeUserAgent(app.userAgentFallback, app.getName());
  const accepted = acceptLanguages(languages);
  const sitesOf = (id: string) => plugins.runnable(id)?.sites ?? [];

  async function load(id: string): Promise<PluginSession> {
    const ses = pluginSession(id);
    const sites = () => sitesOf(id);
    const gate = await startGate({ sites, resolve: (name) => resolveIn(ses, name) });

    if (accepted === '') {
      ses.setUserAgent(userAgent);
    } else {
      ses.setUserAgent(userAgent, accepted);
    }

    ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !filterAllows(sites(), details.url) }));
    await ses.setProxy({
      mode: 'fixed_servers',
      proxyRules: `socks5://127.0.0.1:${gate.port}`,
      proxyBypassRules: '<-loopback>',
    });

    return { session: ses, gate };
  }

  async function clear(id: string): Promise<void> {
    const ses = pluginSession(id);

    await ses.closeAllConnections();
    await ses.clearData();
  }

  const sessions = await createSessions({
    plugins,
    folder: join(app.getPath('sessionData'), 'Partitions'),
    load,
    clear,
  });

  return {
    async request(plugin, request, signal) {
      const { session: ses, gate } = await sessions.of(plugin);

      return makeRequest(request, {
        open: (options) => net.request({ ...options, session: ses }),
        gate,
        sites: () => sitesOf(plugin),
        signal,
      });
    },
  };
}

function pluginSession(id: string): Session {
  return session.fromPartition(pluginPartition(id), { cache: false });
}

/** The addresses `name` resolves to in `ses`, as the session itself resolves it. */
async function resolveIn(ses: Session, name: string): Promise<ResolvedAddress[]> {
  const { endpoints } = await ses.resolveHost(name);

  return endpoints.flatMap(({ address }) => {
    const family = isIP(address);

    return family === 4 || family === 6 ? [{ address, family }] : [];
  });
}
