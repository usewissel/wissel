import { isIP } from 'node:net';
import { join } from 'node:path';
import { isHostError } from '@wissel/sdk';
import type { HttpRequest } from '@wissel/sdk';
import { MAX_COVER_BYTES, MAX_HTTP_BODY_BYTES } from '@wissel/sdk/schemas';
import { app, net, session } from 'electron';
import type { Session } from 'electron';

import type { Plugins } from '../plugins';

import { filterAllows } from './filter';
import { startGate } from './gate';
import type { Gate, ResolvedAddress } from './gate';
import { makeRequest } from './http';
import type { HttpRequestContext, HttpResponse } from './http';
import { coverImage, MAX_IMAGE_BYTES, siteImage } from './images';
import type { SiteCover, SiteImage } from './images';
import { pluginPartition } from './partitions';
import type { RequestContext } from './request';
import { createSessions } from './sessions';
import { streamRequest } from './stream';
import type { StreamHead, StreamSink } from './stream';
import { acceptLanguages, chromeUserAgent } from './user-agent';

/** What a request of `ctx.http` is made for. */
const HTTP_REQUEST: Pick<HttpRequestContext, 'call' | 'limit'> = {
  call: 'ctx.http.request',
  limit: { bytes: MAX_HTTP_BODY_BYTES, reason: 'the most ctx.http hands to a plugin; a file this large is a download' },
};

/** What a request for an image the host shows is made for. */
const IMAGE_REQUEST: Pick<HttpRequestContext, 'call' | 'limit'> = {
  call: 'A request for an image',
  limit: { bytes: MAX_IMAGE_BYTES, reason: 'the most an image the host shows may hold' },
};

/** What a request for the cover of a download is made for. */
const COVER_REQUEST: Pick<HttpRequestContext, 'call' | 'limit'> = {
  call: 'A request for a cover',
  limit: { bytes: MAX_COVER_BYTES, reason: 'the most a cover of a download may hold' },
};

/** What the request of a stream of a download is made for. */
const DOWNLOAD_CALL = 'A download';

/** The types of image the host asks a site for: those it shows. */
const IMAGE_ACCEPT = 'image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.8';

/** The types of image the host asks a site for as the cover of a download: those it writes into a download. */
const COVER_ACCEPT = 'image/jpeg,image/png';

/** A plugin's session, set up for its requests, and the gate every connection of the session goes through. */
interface PluginSession {
  session: Session;
  gate: Gate;
}

/** The sessions of the installed plugins, in which the host makes their requests. */
export interface PluginSessions {
  /** Makes `request` in the session of the plugin `plugin` (`makeRequest`), stopped once `signal` is aborted. */
  request(plugin: string, request: HttpRequest, signal: AbortSignal): Promise<HttpResponse>;
  /**
   * The image at `url`, requested in the session of the plugin `plugin` as `request` makes requests, but with a body
   * of at most 2 MiB, if its status is a success and its bytes hold an image the host shows (`siteImage`); `undefined`
   * if the request is refused or fails, `signal` stops it, or what comes is no such image.
   */
  image(plugin: string, url: string, signal: AbortSignal): Promise<SiteImage | undefined>;
  /**
   * The image at `url` as the cover of a download of the plugin `plugin`, requested in its session as `request` makes
   * requests, asking for a JPEG or a PNG, with a body of at most 16 MiB: the image, if its status is a success and its
   * bytes hold a cover the host writes (`coverImage`); otherwise why there is none, the status, bytes of another type,
   * or a body or a side too large. Rejects as `makeRequest` does once the request is refused or fails on the way, or
   * `signal` stops it.
   */
  cover(plugin: string, url: string, signal: AbortSignal): Promise<SiteCover>;
  /**
   * Fetches `stream`, a stream of a download of the plugin `plugin`, in its session (`streamRequest`), with no limit on
   * its body, which goes to the sink `receive` gives for the response's head; stopped once `signal` is aborted.
   */
  stream(
    plugin: string,
    stream: Pick<HttpRequest, 'url' | 'headers'>,
    signal: AbortSignal,
    receive: (head: StreamHead) => StreamSink
  ): Promise<number>;
  /** The session of the plugin `plugin`, set up as for its requests, for a window that shows a site's page in it. */
  session(plugin: string): Promise<Session>;
  /**
   * Signs the plugin `plugin` out of every site: deletes everything its session keeps, cookies and the sites' storage
   * among it (`clearData`), leaving its connections open.
   */
  signOut(plugin: string): Promise<void>;
  /** Whether the session of the plugin `plugin` holds any cookie. */
  holdsCookies(plugin: string): Promise<boolean>;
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
 * session's filter cancels every request outside those sites as well, and the session refuses every permission a page
 * in it asks for or is checked against, devices included. The requests of `ctx.http`, those for the images the host
 * shows from the plugin's sites, and those of the covers and the streams of its downloads are made in it with
 * `net.request` (`makeRequest`, `streamRequest`).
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
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.setDevicePermissionHandler(() => false);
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

  /** What a request in the session of the plugin `plugin` is made with, stopped once `signal` is aborted. */
  async function contextOf(plugin: string, signal: AbortSignal): Promise<Omit<RequestContext, 'call'>> {
    const { session: ses, gate } = await sessions.of(plugin);

    return { open: (options) => net.request({ ...options, session: ses }), gate, sites: () => sitesOf(plugin), signal };
  }

  /** Makes `request` in the session of the plugin `plugin`, for what `purpose` names (`makeRequest`). */
  async function send(
    plugin: string,
    request: HttpRequest,
    signal: AbortSignal,
    purpose: Pick<HttpRequestContext, 'call' | 'limit'>
  ): Promise<HttpResponse> {
    return makeRequest(request, { ...(await contextOf(plugin, signal)), ...purpose });
  }

  return {
    request: (plugin, request, signal) => send(plugin, request, signal, HTTP_REQUEST),
    async image(plugin, url, signal) {
      try {
        const response = await send(plugin, { url, headers: { Accept: IMAGE_ACCEPT } }, signal, IMAGE_REQUEST);

        return response.status >= 200 && response.status < 300 ? siteImage(response.body) : undefined;
      } catch (error) {
        if (signal.aborted || isHostError(error)) {
          return undefined;
        }

        throw error;
      }
    },
    async cover(plugin, url, signal) {
      let response: HttpResponse;

      try {
        response = await send(plugin, { url, headers: { Accept: COVER_ACCEPT } }, signal, COVER_REQUEST);
      } catch (error) {
        if (isHostError(error) && error.code === 'too-large') {
          return { kind: 'too-large' };
        }

        throw error;
      }

      if (response.status < 200 || response.status >= 300) {
        return { kind: 'status', status: response.status };
      }

      return coverImage(response.body);
    },
    async stream(plugin, stream, signal, receive) {
      return streamRequest(stream, { ...(await contextOf(plugin, signal)), call: DOWNLOAD_CALL }, receive);
    },
    async session(plugin) {
      return (await sessions.of(plugin)).session;
    },
    async signOut(plugin) {
      await (await sessions.of(plugin)).session.clearData();
    },
    async holdsCookies(plugin) {
      return (await (await sessions.of(plugin)).session.cookies.get({})).length > 0;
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
