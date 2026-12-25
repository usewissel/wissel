import { addressScope, isPublicAddress, sameAddress } from './addresses.js';

/**
 * A host name a manifest declares among its sites: lowercase ASCII, with at least two labels and a last label that
 * starts with a letter, optionally preceded by `*.` for every subdomain of that name, at any depth, but not the name
 * itself. A name outside ASCII is written in punycode. No scheme, port or path, no IP address.
 */
export const SITE_PATTERN = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * An IP address a manifest declares among its sites, as `URL` writes it in a host name: IPv4 in dotted decimal
 * without leading zeros, IPv6 in brackets. Whether an IPv6 address is written exactly as `URL` writes it is
 * `siteProblem`'s to tell.
 */
export const ADDRESS_SITE_PATTERN =
  /^(?:(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)|\[[0-9a-f:.]+\])$/;

/**
 * The entry of a manifest's sites that stands for every public site. Besides it, the list holds only sites that are
 * not public: `localhost` and IP addresses the public internet does not reach.
 */
export const EVERY_SITE = '*';

/** The site that stands for the user's own computer. */
export const LOCALHOST = 'localhost';

/**
 * Whether `hostname`, as `URL` gives it, belongs to the sites a manifest declares. `*` stands for every public site:
 * every name but `localhost` and the names under it, and every public IP address. A declared name, address or
 * `localhost` stands for itself alone, and `*.archive.org` for every name under `archive.org`. The comparison is
 * exact: `archive.org.` with its trailing dot is not `archive.org`. Where a name leads once resolved is
 * `sitesAllowAddress`'s to tell.
 */
export function sitesAllow(sites: readonly string[], hostname: string): boolean {
  if (hostname === '') {
    return false;
  }

  return sites.some((site) => {
    if (site === EVERY_SITE) {
      return addressScope(hostname) === undefined ? !isLocalhostName(hostname) : isPublicAddress(hostname);
    }

    if (site.startsWith('*.')) {
      return hostname.endsWith(site.slice(1));
    }

    return hostname === site;
  });
}

/**
 * Whether a connection to `address`, an address `hostname` resolved to, stays within the sites a manifest declares:
 * `hostname` belongs to them (`sitesAllow`), and `address` is one it may lead to. An IP address leads only to itself,
 * `localhost` only to the user's own computer, and every other name only to public addresses, under `*` and when
 * declared alike: a name pointed at the local network, as DNS rebinding does, is refused. `hostname` is as `URL`
 * gives it, `address` as a resolver gives it. A caller that resolves names checks `hostname` with `sitesAllow` before
 * it resolves it, so that a name outside the sites is never looked up, then every address with this function.
 */
export function sitesAllowAddress(sites: readonly string[], hostname: string, address: string): boolean {
  if (!sitesAllow(sites, hostname)) {
    return false;
  }

  if (addressScope(hostname) !== undefined) {
    return sameAddress(hostname, address);
  }

  if (hostname === LOCALHOST) {
    return addressScope(address) === 'loopback';
  }

  return isPublicAddress(address);
}

/**
 * Whether the sites `granted` cover `site`, a site a manifest declares: every host name that `site` stands for belongs
 * to them. `*` covers `*`, every name and every public IP address, but not `localhost` or an address the public
 * internet does not reach; `*.archive.org` covers `www.archive.org` and `*.us.archive.org`, but not `archive.org`.
 */
export function sitesCover(granted: readonly string[], site: string): boolean {
  if (site === EVERY_SITE) {
    return granted.includes(EVERY_SITE);
  }

  if (site.startsWith('*.')) {
    return granted.some(
      (entry) => entry === EVERY_SITE || (entry.startsWith('*.') && site.slice(1).endsWith(entry.slice(1)))
    );
  }

  return sitesAllow(granted, site);
}

/**
 * Whether `site`, a site a manifest declares, is on the user's own computer or in the local network: `localhost`, or
 * an IP address the public internet does not reach. The user sees such sites apart at install.
 */
export function isLocalSite(site: string): boolean {
  return site === LOCALHOST || (addressScope(site) !== undefined && !isPublicAddress(site));
}

/**
 * Returns why `site`, which `SITE_PATTERN` or `ADDRESS_SITE_PATTERN` matches, is still no site a manifest may declare,
 * or `undefined` if it is one: an IPv6 address must be written as `URL` writes it, and a name under `localhost` is the
 * user's own computer, which a manifest declares as `localhost`.
 */
export function siteProblem(site: string): string | undefined {
  if (site.startsWith('[')) {
    const hostname = URL.parse(`http://${site}/`)?.hostname;

    if (hostname === undefined || addressScope(site) === undefined) {
      return 'The site is not an IP address';
    }

    return hostname === site ? undefined : `A URL writes this address as ${hostname}`;
  }

  if (isLocalhostName(site) && site !== LOCALHOST) {
    return `A name under ${LOCALHOST} is the user's own computer, which the sites declare as ${LOCALHOST}`;
  }

  return undefined;
}

/** Whether `hostname` is `localhost` or a name under it, with or without a trailing dot (RFC 6761). */
function isLocalhostName(hostname: string): boolean {
  const name = hostname.endsWith('.') ? hostname.slice(0, -1) : hostname;

  return name === LOCALHOST || name.endsWith(`.${LOCALHOST}`);
}
