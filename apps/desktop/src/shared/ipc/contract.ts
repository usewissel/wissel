import * as z from 'zod';

import {
  downloadItemSchema,
  downloadsPageSchema,
  downloadsPanelChangeSchema,
  downloadsPanelSchema,
  historyPageSchema,
  queuePageSchema,
  transferSchema,
} from './downloads';
import { isWebLink, MAX_LINK_LENGTH } from './links';
import { openPickerSchema, rememberedChoiceSchema } from './pickers';
import { installedPluginSchema, reviewOutcomeSchema } from './plugins';
import { runSchema } from './runs';
import { settingsFieldSchema, settingValueSchema } from './settings';
import { signInRequestSchema } from './signin';

const revisionSchema = z.number().int().nonnegative();

const appInfoSchema = z.object({ name: z.string(), version: z.string() });

const pluginsSchema = z.array(installedPluginSchema);

const runsSchema = z.array(runSchema);

const pickersSchema = z.array(openPickerSchema);

const rememberedSchema = z.array(rememberedChoiceSchema);

const signInsSchema = z.array(signInRequestSchema);

const countSchema = z.number().int().nonnegative();

/**
 * How many items the download queue holds, and a number that grows whenever the queue changes, an item starting or its
 * thumbnail coming included, at which the interface asks for the pages it shows again.
 */
const queueSchema = z.object({ count: countSchema, changes: countSchema });

const transfersSchema = z.array(transferSchema);

/**
 * How many items the history of downloads holds; how many of them retrying every item would queue again, those that
 * failed or stopped of the plugins that may run now; and a number that grows whenever the history changes, at which the
 * interface asks for the pages it shows again.
 */
const historySchema = z.object({ count: countSchema, retryable: countSchema, changes: countSchema });

/** The state of the main process that the interface mirrors, by slice, each with the revision of its last change. */
const stateSnapshotSchema = z.object({
  app: z.object({ revision: revisionSchema, value: appInfoSchema }),
  /** The installed plugins, in the order they were first installed. */
  plugins: z.object({ revision: revisionSchema, value: pluginsSchema }),
  /** The last run of each plugin that has one, in the order they started. */
  runs: z.object({ revision: revisionSchema, value: runsSchema }),
  /** The pickers open now, in the order the plugins asked for them. */
  pickers: z.object({ revision: revisionSchema, value: pickersSchema }),
  /** The answers the user asked the picker to remember, in the order they were first remembered. */
  remembered: z.object({ revision: revisionSchema, value: rememberedSchema }),
  /** The plugins' requests that the user sign in, waiting now, in the order the plugins made them. */
  signIns: z.object({ revision: revisionSchema, value: signInsSchema }),
  /** The download queue, counted; its items come a page at a time. */
  queue: z.object({ revision: revisionSchema, value: queueSchema }),
  /** How far the items downloading have got. */
  transfers: z.object({ revision: revisionSchema, value: transfersSchema }),
  /** The history of downloads, counted; its items come a page at a time. */
  history: z.object({ revision: revisionSchema, value: historySchema }),
  /** The downloads panel, as the main process keeps it for the app's run. */
  downloadsPanel: z.object({ revision: revisionSchema, value: downloadsPanelSchema }),
});

/** A change to one slice of the mirrored state: the slice whole, with the revision of the change. */
const stateChangeSchema = z.discriminatedUnion('slice', [
  z.object({ slice: z.literal('app'), revision: revisionSchema, value: appInfoSchema }),
  z.object({ slice: z.literal('plugins'), revision: revisionSchema, value: pluginsSchema }),
  z.object({ slice: z.literal('runs'), revision: revisionSchema, value: runsSchema }),
  z.object({ slice: z.literal('pickers'), revision: revisionSchema, value: pickersSchema }),
  z.object({ slice: z.literal('remembered'), revision: revisionSchema, value: rememberedSchema }),
  z.object({ slice: z.literal('signIns'), revision: revisionSchema, value: signInsSchema }),
  z.object({ slice: z.literal('queue'), revision: revisionSchema, value: queueSchema }),
  z.object({ slice: z.literal('transfers'), revision: revisionSchema, value: transfersSchema }),
  z.object({ slice: z.literal('history'), revision: revisionSchema, value: historySchema }),
  z.object({ slice: z.literal('downloadsPanel'), revision: revisionSchema, value: downloadsPanelSchema }),
]);

const pluginIdSchema = z.strictObject({ id: z.string() });

const reviewTokenSchema = z.strictObject({ token: z.string() });

/** A link Wissel takes: an absolute `http:` or `https:` URL of at most `MAX_LINK_LENGTH` characters. */
const linkSchema = z.string().max(MAX_LINK_LENGTH).refine(isWebLink, 'The link is not an http or https URL');

/** The calls the interface makes to the main process: the schema of each call's argument and of its result. */
export const calls = {
  'state:snapshot': { args: z.undefined(), result: stateSnapshotSchema },
  /** Asks the user for a `.wissel` archive in a dialog of the main process, and holds the plugin in it for review. */
  'plugins:choose-archive': { args: z.undefined(), result: reviewOutcomeSchema },
  /** Asks the user for a plugin's folder in a dialog of the main process, and holds the plugin in it for review. */
  'plugins:choose-folder': { args: z.undefined(), result: reviewOutcomeSchema },
  /** Holds for review again the installed plugin loaded from a folder, as when it asks for more than it was granted. */
  'plugins:review': { args: pluginIdSchema, result: reviewOutcomeSchema },
  /** Installs the plugin held for review under the token. */
  'plugins:install': { args: reviewTokenSchema, result: z.void() },
  /** Lets go of the plugin held for review under the token. */
  'plugins:dismiss': { args: reviewTokenSchema, result: z.void() },
  'plugins:set-enabled': { args: z.strictObject({ id: z.string(), enabled: z.boolean() }), result: z.void() },
  'plugins:remove': { args: pluginIdSchema, result: z.void() },
  /**
   * The installed plugins whose match patterns fit the link, by id: those with patterns of their own first, then those
   * for any link, each in the order they were first installed.
   */
  'links:match': {
    args: z.strictObject({ url: linkSchema }),
    result: z.object({ plugins: z.array(z.string()) }),
  },
  /** Hands the link to the installed plugin, whose match patterns must fit it, in place of the plugin's last run. */
  'runs:start': { args: z.strictObject({ id: z.string(), url: linkSchema }), result: z.void() },
  /** Cancels the plugin's run while it is running. */
  'runs:cancel': { args: pluginIdSchema, result: z.void() },
  /** Lets go of the plugin's last run, once it is over. */
  'runs:dismiss': { args: pluginIdSchema, result: z.void() },
  /**
   * Shows the DevTools of the sandbox of the plugin loaded from a folder, opening the sandbox if it has none; refused
   * while the plugin may not run.
   */
  'runs:devtools': { args: pluginIdSchema, result: z.void() },
  /**
   * Answers the open picker: a picker of one option with the option the user chose, remembering it under the picker's
   * question or forgetting what is remembered there, a picker of several with the options the user checked; or closes
   * the picker with `null`. A picker no longer open is let be.
   */
  'pickers:answer': {
    args: z.strictObject({
      token: z.string(),
      answer: z
        .union([
          z.strictObject({ id: z.string(), remember: z.boolean() }),
          z.strictObject({ ids: z.array(z.string()) }),
        ])
        .nullable(),
    }),
    result: z.void(),
  },
  /** Forgets the answer remembered for the plugin under the question. */
  'pickers:forget': { args: z.strictObject({ id: z.string(), rememberAs: z.string() }), result: z.void() },
  /** A page of the download queue, by its number from 0: `DOWNLOADS_PAGE` items, in the order they were queued. */
  'downloads:queue': { args: downloadsPageSchema, result: queuePageSchema },
  /** A page of the history of downloads, by its number from 0: `DOWNLOADS_PAGE` items, the last to end first. */
  'downloads:history': { args: downloadsPageSchema, result: historyPageSchema },
  /** Cancels the item of the download queue; an item no longer in the queue is let be. */
  'downloads:cancel': { args: downloadItemSchema, result: z.void() },
  /** Opens, closes or resizes the downloads panel, as the argument says. */
  'downloads:panel': { args: downloadsPanelChangeSchema, result: z.void() },
  /** Cancels every item of the download queue. */
  'downloads:cancel-all': { args: z.undefined(), result: z.void() },
  /**
   * Queues again from the start the item that failed, was cancelled or stopped, if its plugin may run now and the queue
   * takes one more item of it; `unavailable` if its plugin may not run, `full` if the queue holds the most of its items.
   */
  'downloads:retry': { args: downloadItemSchema, result: z.enum(['queued', 'unavailable', 'full']) },
  /**
   * Queues again from the start the items that failed or stopped of every plugin that may run now, as many of each
   * plugin's as the queue takes, in the order they were first queued: how many were queued, and how many the queue did
   * not take.
   */
  'downloads:retry-all': {
    args: z.undefined(),
    result: z.object({ queued: countSchema, left: countSchema }),
  },
  /** Shows the saved file of the finished item in the system's file manager; `missing` if it is no longer there. */
  'downloads:reveal': { args: downloadItemSchema, result: z.enum(['shown', 'missing']) },
  /**
   * The fields of the settings form of the installed plugin, with their current values, or `null` while its files do
   * not pass the check or declare no settings.
   */
  'settings:form': { args: pluginIdSchema, result: z.array(settingsFieldSchema).nullable() },
  /**
   * Saves the value of the plugin's setting: `saved`; `invalid` when the setting does not take the value; `unavailable`
   * when the plugin's files do not pass the check or no longer declare the setting.
   */
  'settings:set': {
    args: z.strictObject({ id: z.string(), key: z.string(), value: settingValueSchema }),
    result: z.enum(['saved', 'invalid', 'unavailable']),
  },
  /** Deletes every value saved for the plugin's settings, which then have their defaults. */
  'settings:reset': { args: pluginIdSchema, result: z.void() },
  /**
   * Opens the plugin's sign-in window at the sign-in page, or at the first the plugin declares, or brings the window to
   * the front if it is open; refused while the plugin may not run, and for a page it does not declare.
   */
  'sign-in:open': { args: z.strictObject({ id: z.string(), page: z.string().optional() }), result: z.void() },
  /** Resolves the plugin's request that the user sign in, which the user declined; a request no longer waiting is let be. */
  'sign-in:skip': { args: z.strictObject({ token: z.string() }), result: z.void() },
  /** Closes the plugin's sign-in window, if it is open, and signs the plugin out of every site. */
  'sign-in:sign-out': { args: pluginIdSchema, result: z.void() },
} satisfies Record<string, { args: z.ZodType; result: z.ZodType }>;

/** The events the main process sends to the interface: the schema of each event's payload. */
export const events = {
  'state:changed': stateChangeSchema,
} satisfies Record<string, z.ZodType>;

export type StateSnapshot = z.output<typeof stateSnapshotSchema>;
export type State = { [Slice in keyof StateSnapshot]: StateSnapshot[Slice]['value'] };
export type StateChange = z.output<typeof stateChangeSchema>;

export type CallChannel = keyof typeof calls;
export type CallArgs<Channel extends CallChannel> = z.input<(typeof calls)[Channel]['args']>;
export type CallResult<Channel extends CallChannel> = z.output<(typeof calls)[Channel]['result']>;

export type EventChannel = keyof typeof events;
export type EventPayload<Channel extends EventChannel> = z.output<(typeof events)[Channel]>;
