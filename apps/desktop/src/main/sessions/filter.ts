import { sitesAllow } from '@wissel/sdk/schemas';

/** The schemes the filter of a plugin's session lets through: those of the web, and those of WebSocket. */
const SCHEMES = new Set(['http:', 'https:', 'ws:', 'wss:']);

/**
 * Whether the filter of a plugin's session lets a request for `url` through: an `http:` or `https:` address on one of
 * `sites`, the sites the plugin may reach, or a `ws:` or `wss:` address on one of them, which a page in the session
 * opens a WebSocket to. It backs up the host's own checks and the gate, so whatever they miss is still cancelled before
 * it reaches a site.
 */
export function filterAllows(sites: readonly string[], url: string): boolean {
  const parsed = URL.parse(url);

  return parsed !== null && SCHEMES.has(parsed.protocol) && sitesAllow(sites, parsed.hostname);
}
