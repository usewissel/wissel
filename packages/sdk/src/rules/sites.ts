/**
 * A site a plugin declares in its manifest: a host name in lowercase ASCII, with at least two labels and a last
 * label that starts with a letter, optionally preceded by `*.` for every subdomain of that name, at any depth, but
 * not the name itself. A name outside ASCII is written in punycode. No scheme, port or path, no IP address.
 */
export const SITE_PATTERN = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The entry of a manifest's sites that stands for every site; it is the only entry when present. */
export const EVERY_SITE = '*';

/**
 * Whether `hostname`, as `URL` gives it, belongs to the sites a manifest declares. The comparison is exact:
 * `archive.org.` with its trailing dot is not `archive.org`.
 */
export function sitesAllow(sites: readonly string[], hostname: string): boolean {
  if (hostname === '') {
    return false;
  }

  return sites.some((site) => {
    if (site === EVERY_SITE) {
      return true;
    }

    if (site.startsWith('*.')) {
      return hostname.endsWith(site.slice(1));
    }

    return hostname === site;
  });
}

/**
 * Whether the sites `granted` cover `site`, a site a manifest declares: every host name that `site` stands for belongs
 * to them. `*` covers every site; `*.archive.org` covers `www.archive.org` and `*.us.archive.org`, but not
 * `archive.org`.
 */
export function sitesCover(granted: readonly string[], site: string): boolean {
  if (granted.includes(EVERY_SITE)) {
    return true;
  }

  if (site === EVERY_SITE) {
    return false;
  }

  if (site.startsWith('*.')) {
    return granted.some((entry) => entry.startsWith('*.') && site.slice(1).endsWith(entry.slice(1)));
  }

  return sitesAllow(granted, site);
}
