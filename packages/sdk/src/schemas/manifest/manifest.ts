import * as z from 'zod';

import {
  ADDRESS_SITE_PATTERN,
  EVERY_SITE,
  isLocalSite,
  LOCALHOST,
  SITE_PATTERN,
  siteProblem,
  sitesAllow,
} from '../../rules/sites.js';
import { API_VERSION_PATTERN } from '../../rules/versions.js';
import { addRepeatIssues, httpsUrlSchema, relativePathSchema } from '../common.js';

import { localeTagSchema, textRefSchema } from './locale.js';
import { settingsSchema } from './settings.js';

const EVERY_LINK = '*';

/** A plugin's id, `publisher.name` (ADR-0017). */
export const pluginIdSchema = z
  .string()
  .max(64)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/);

/** A plugin's own version: semver 2.0. */
export const versionSchema = z
  .string()
  .regex(
    /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/
  );

/**
 * The Wissel versions a plugin was built for: a caret range on a minor version, `^X.Y.0`, meaning Wissel X.Y and
 * every later version with the same major, or for `0.x` only that minor (ADR-0009).
 */
export const apiVersionSchema = z.string().regex(API_VERSION_PATTERN);

/**
 * A pattern of the links a plugin handles: `*` for any link, or a pattern in `URLPattern` syntax (ADR-0015) without
 * regular expression groups.
 */
export const matchPatternSchema = z.string().superRefine((pattern, ctx) => {
  if (pattern === EVERY_LINK) {
    return;
  }

  let compiled: URLPattern;

  try {
    compiled = new URLPattern(pattern);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'The pattern is not a valid URLPattern' });
    return;
  }

  if (compiled.hasRegExpGroups) {
    ctx.addIssue({ code: 'custom', message: 'The pattern has a regular expression group' });
  }
});

/**
 * A site a plugin may reach: `*` for every public site, a host name, `localhost` for the user's own computer, or an
 * IP address as `URL` writes it.
 */
export const siteSchema = z
  .union([
    z.literal(EVERY_SITE),
    z.literal(LOCALHOST),
    z.string().regex(ADDRESS_SITE_PATTERN),
    z.string().max(253).regex(SITE_PATTERN),
  ])
  .superRefine((site, ctx) => {
    const problem = siteProblem(site);

    if (problem) {
      ctx.addIssue({ code: 'custom', message: problem });
    }
  });

const permissionsSchema = z
  .strictObject({
    sites: z.array(siteSchema).superRefine((sites, ctx) => {
      addPublicNextToEverySiteIssues(sites, ctx);
      addRepeatIssues(sites, ctx, (index) => [index]);
    }),
    signIn: z.array(z.strictObject({ url: httpsUrlSchema })).default([]),
    tools: z
      .array(z.enum(['ffmpeg']))
      .superRefine((tools, ctx) => addRepeatIssues(tools, ctx, (index) => [index]))
      .default([]),
  })
  .superRefine((permissions, ctx) => {
    permissions.signIn.forEach((page, index) => {
      const hostname = URL.parse(page.url)?.hostname;

      if (hostname !== undefined && !sitesAllow(permissions.sites, hostname)) {
        ctx.addIssue({
          code: 'custom',
          message: 'The sign-in page is not on a site the plugin declares',
          path: ['signIn', index, 'url'],
        });
      }
    });
  });

/** A plugin's manifest, `manifest.json` at the root of its archive. */
export const manifestSchema = z.strictObject({
  $schema: z.string().optional(),
  id: pluginIdSchema,
  version: versionSchema,
  apiVersion: apiVersionSchema,
  main: relativePathSchema,
  icon: relativePathSchema,
  locales: relativePathSchema,
  defaultLocale: localeTagSchema,
  name: textRefSchema,
  description: textRefSchema,
  matches: z
    .array(matchPatternSchema)
    .min(1)
    .superRefine((matches, ctx) => {
      addWildcardNotAloneIssue(matches, EVERY_LINK, ctx);
      addRepeatIssues(matches, ctx, (index) => [index]);
    }),
  probe: z.boolean().default(false),
  permissions: permissionsSchema,
  screen: z.boolean().default(false),
  settings: settingsSchema.default([]),
});

/** A manifest as the host holds it once parsed, with the defaults filled in. */
export type Manifest = z.output<typeof manifestSchema>;

/** A manifest as its author writes it. */
export type ManifestInput = z.input<typeof manifestSchema>;

/** Adds an issue for every site next to `*` that `*` covers: only sites that are not public may stand beside it. */
function addPublicNextToEverySiteIssues(sites: readonly string[], ctx: z.RefinementCtx): void {
  if (!sites.includes(EVERY_SITE)) {
    return;
  }

  sites.forEach((site, index) => {
    if (site !== EVERY_SITE && !isLocalSite(site)) {
      ctx.addIssue({
        code: 'custom',
        message: `${EVERY_SITE} stands for every public site; only ${LOCALHOST} and addresses outside the public internet may stand beside it`,
        path: [index],
      });
    }
  });
}

function addWildcardNotAloneIssue(entries: readonly string[], wildcard: string, ctx: z.RefinementCtx): void {
  if (entries.length > 1 && entries.includes(wildcard)) {
    ctx.addIssue({ code: 'custom', message: `${wildcard} stands for everything and must be the only entry` });
  }
}
