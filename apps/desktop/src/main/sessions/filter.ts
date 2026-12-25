import { sitesAllow } from '@wissel/sdk/schemas';

/**
 * Whether the filter of a plugin's session lets a request for `url` through: an `http:` or `https:` address on one of
 * `sites`, the sites the plugin may reach. It backs up the host's own checks and the gate, so whatever they miss is
 * still cancelled before it reaches a site.
 */
export function filterAllows(sites: readonly string[], url: string): boolean {
  const parsed = URL.parse(url);

  return (
    parsed !== null &&
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    sitesAllow(sites, parsed.hostname)
  );
}
