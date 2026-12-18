import type { Session } from 'electron';

export interface FilterEntry {
  url: string;
  resourceType: string;
  allowed: boolean;
}

/** A site is a host (`archive.org`) or every subdomain of one (`*.archive.org`). */
export function isDeclared(hostname: string, sites: string[]): boolean {
  return sites.some((site) => (site.startsWith('*.') ? hostname.endsWith(site.slice(1)) : hostname === site));
}

/** Cancels every http(s) and ws(s) request of `ses` to a host outside `sites`, and records each decision. */
export function installSiteFilter(ses: Session, sites: string[]): FilterEntry[] {
  const log: FilterEntry[] = [];

  ses.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url);
    const allowed = !['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) || isDeclared(url.hostname, sites);

    log.push({ url: details.url, resourceType: details.resourceType, allowed });
    callback({ cancel: !allowed });
  });

  return log;
}
