import { isLocalSite, sitesCover } from '@wissel/sdk/schemas';

import type { Permissions } from './registry';

/** A permission a plugin asks for, and whether the user has not granted it before. */
export interface MarkedPermission {
  value: string;
  added: boolean;
}

/**
 * The permissions a plugin asks for, each marked as added if the user has not granted it before. Its sites are split
 * in two: `localSites` holds those on the user's own computer or in the local network, `sites` all the others.
 */
export interface MarkedPermissions {
  sites: MarkedPermission[];
  localSites: MarkedPermission[];
  signIn: MarkedPermission[];
  tools: MarkedPermission[];
}

/**
 * Marks each permission of `requested` that `granted` does not cover as added. A site is covered when the granted
 * sites cover every host name it stands for; a sign-in page and a tool, when they were granted as they are. Nothing
 * is added when nothing was granted before, as for a plugin not yet installed.
 */
export function markPermissions(granted: Permissions | undefined, requested: Permissions): MarkedPermissions {
  const sites = requested.sites.map((site) => ({
    value: site,
    added: granted !== undefined && !sitesCover(granted.sites, site),
  }));

  return {
    sites: sites.filter(({ value }) => !isLocalSite(value)),
    localSites: sites.filter(({ value }) => isLocalSite(value)),
    signIn: requested.signIn.map(({ url }) => ({
      value: url,
      added: granted !== undefined && !granted.signIn.some((page) => page.url === url),
    })),
    tools: requested.tools.map((tool) => ({
      value: tool,
      added: granted !== undefined && !granted.tools.includes(tool),
    })),
  };
}

/** Whether `requested` asks for a permission that `granted` does not cover. */
export function asksForMore(granted: Permissions, requested: Permissions): boolean {
  const { sites, localSites, signIn, tools } = markPermissions(granted, requested);

  return [...sites, ...localSites, ...signIn, ...tools].some((permission) => permission.added);
}
