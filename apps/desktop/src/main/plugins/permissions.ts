import { sitesCover } from '@wissel/sdk/schemas';

import type { Permissions } from './registry';

/** A permission a plugin asks for, and whether the user has not granted it before. */
export interface MarkedPermission {
  value: string;
  added: boolean;
}

/** The permissions a plugin asks for, each marked as added if the user has not granted it before. */
export interface MarkedPermissions {
  sites: MarkedPermission[];
  signIn: MarkedPermission[];
  tools: MarkedPermission[];
}

/**
 * Marks each permission of `requested` that `granted` does not cover as added. A site is covered when the granted
 * sites cover every host name it stands for; a sign-in page and a tool, when they were granted as they are. Nothing
 * is added when nothing was granted before, as for a plugin not yet installed.
 */
export function markPermissions(granted: Permissions | undefined, requested: Permissions): MarkedPermissions {
  return {
    sites: requested.sites.map((site) => ({
      value: site,
      added: granted !== undefined && !sitesCover(granted.sites, site),
    })),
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
  const { sites, signIn, tools } = markPermissions(granted, requested);

  return [...sites, ...signIn, ...tools].some((permission) => permission.added);
}
