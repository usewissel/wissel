import * as z from 'zod';

/** Something that keeps a plugin from passing the host's check, told for the plugin's author. */
const problemSchema = z.object({
  /** The path inside the plugin of the file or archive entry it is in, or `null` for the plugin as a whole. */
  file: z.string().nullable(),
  /** Where in that file, such as `permissions.sites.0` in the manifest, or `null` for the file as a whole. */
  path: z.string().nullable(),
  message: z.string(),
});

/** A plugin's name and description in the user's language, and its version. */
const pluginDetailsSchema = z.object({ name: z.string(), description: z.string(), version: z.string() });

/**
 * An installed plugin, as the slice `plugins` of the mirrored state holds it. Its icon is at `pluginIconUrl` with its
 * id and revision.
 */
export const installedPluginSchema = z.object({
  id: z.string(),
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('archive') }),
    z.object({ kind: z.literal('folder'), path: z.string() }),
  ]),
  enabled: z.boolean(),
  /** The details of the plugin's files as they read now, or `null` while they do not pass the check. */
  details: pluginDetailsSchema.nullable(),
  status: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('ready') }),
    z.object({ kind: z.literal('needs-consent') }),
    z.object({ kind: z.literal('incompatible'), apiVersion: z.string() }),
    z.object({ kind: z.literal('invalid'), problems: z.array(problemSchema) }),
  ]),
  /** Whether the plugin's files declare settings, which they do only while they pass the check. */
  hasSettings: z.boolean(),
  /** The sign-in pages the plugin's files declare, none while they do not pass the check. */
  signIn: z.array(z.string()),
  /** A number that grows whenever the plugin's files are read again, and never repeats for an id while the app runs. */
  revision: z.number().int().nonnegative(),
});

/** A permission a plugin asks for, and whether the user has not granted it before. */
const markedPermissionSchema = z.object({ value: z.string(), added: z.boolean() });

/** Why a plugin is not installed: it is built for other versions of Wissel, or something in it is wrong. */
const refusalSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('incompatible'), apiVersion: z.string(), appVersion: z.string() }),
  z.object({ kind: z.literal('invalid'), problems: z.array(problemSchema) }),
]);

/**
 * A plugin held for the user to review before it is installed. Its icon is at `reviewIconUrl` with its token, which
 * also names it to `plugins:install` and `plugins:dismiss`.
 */
const reviewSchema = z.object({
  token: z.string(),
  id: z.string(),
  details: pluginDetailsSchema,
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('archive'), file: z.string() }),
    z.object({ kind: z.literal('folder'), path: z.string() }),
  ]),
  /**
   * The installed plugin with the same id, which installing this one replaces; `signIn` tells whether installing it
   * hands this one the installed plugin's sign-ins, as it does unless that plugin has no sign-in page granted or this
   * one comes from the folder it is loaded from.
   */
  replaces: z
    .object({ version: z.string(), source: z.enum(['archive', 'folder']), older: z.boolean(), signIn: z.boolean() })
    .nullable(),
  /**
   * Whether the installed plugin's sign-ins pass to this one and it may be signed in to sites: its session holds a
   * cookie. Installing this one then lets it act on the user's behalf on those sites, as far as its permissions allow.
   */
  signedIn: z.boolean(),
  /**
   * The permissions the plugin asks for: its sites on the user's own computer or in the local network apart, in
   * `localSites`; a site of `*` stands for every public site.
   */
  permissions: z.object({
    sites: z.array(markedPermissionSchema),
    localSites: z.array(markedPermissionSchema),
    signIn: z.array(markedPermissionSchema),
    tools: z.array(markedPermissionSchema),
  }),
});

/** What came of choosing a plugin to install: the user cancelled the choice, the plugin is refused, or it is held for review. */
export const reviewOutcomeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('cancelled') }),
  z.object({ kind: z.literal('refused'), refusal: refusalSchema }),
  z.object({ kind: z.literal('review'), review: reviewSchema }),
]);

export type InstalledPlugin = z.output<typeof installedPluginSchema>;
export type ReviewOutcome = z.output<typeof reviewOutcomeSchema>;
export type Review = z.output<typeof reviewSchema>;
export type Refusal = z.output<typeof refusalSchema>;
export type Problem = z.output<typeof problemSchema>;
