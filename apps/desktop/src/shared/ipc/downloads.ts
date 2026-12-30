import * as z from 'zod';

/** The items a page of the download queue or of the history holds. */
export const DOWNLOADS_PAGE = 50;

/** The number of a download item, which names it in the calls about it and in the address of its thumbnail. */
const itemIdSchema = z.number().int().positive();

/**
 * Why the cover of a download item could not be had: its request was refused or failed on the way, the site answered
 * with a status other than a success, which it tells, its body or a side is larger than the host takes, or it is no
 * JPEG or PNG image.
 */
const coverFailureSchema = z.object({
  reason: z.enum(['forbidden', 'network', 'status', 'too-large', 'type']),
  status: z.number().optional(),
  message: z.string(),
});

/**
 * Why a download item failed, and what happened, as the main process tells it: its request was refused as outside the
 * plugin's sites (`forbidden`) or failed on the way (`network`); the site answered with a status the download does not
 * take (`status`); the file could not be written or saved (`file`), with the system's code for why, if it gave one; the
 * playlist of an HLS stream is not one the host downloads (`playlist`): a master playlist, a live one, one encrypted
 * otherwise than the host decrypts, one it cannot read, or one too large; or its streams could not be put together
 * (`ffmpeg`), as ffmpeg was not there to run or failed. The history may also hold items that failed as their cover
 * could not be had (`cover`), which the main process does not end an item with: it saves such an item without its
 * cover.
 */
const failureSchema = z.union([
  z.object({ kind: z.enum(['forbidden', 'network']), message: z.string() }),
  z.object({ kind: z.literal('status'), status: z.number(), message: z.string() }),
  z.object({ kind: z.literal('file'), message: z.string(), code: z.string().optional() }),
  z.object({
    kind: z.literal('playlist'),
    reason: z.enum(['master', 'live', 'encrypted', 'invalid', 'too-large']),
    message: z.string(),
  }),
  coverFailureSchema.extend({ kind: z.literal('cover') }),
  z.object({ kind: z.literal('ffmpeg'), reason: z.enum(['missing', 'failed']), message: z.string() }),
]);

/**
 * How a download item ended: finished, saved at a path relative to its plugin's download folder, without the cover it
 * named if that could not be had, telling why; failed; cancelled by the user; or stopped, as its plugin could no longer
 * run or the app quit before it was over.
 */
const endingSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('finished'),
    savedPath: z.string(),
    size: z.number(),
    coverFailure: coverFailureSchema.optional(),
  }),
  z.object({ kind: z.literal('failed'), failure: failureSchema }),
  z.object({ kind: z.literal('cancelled') }),
  z.object({ kind: z.literal('stopped'), reason: z.enum(['plugin', 'quit']) }),
]);

/**
 * An item of the download queue, not over yet, as a page of the queue holds it: the plugin that queued it, what to show
 * for it, the path the plugin asked for, and whether it is downloading rather than waiting for its turn. Its
 * thumbnail, if it has one, is at `downloadThumbnailUrl` with its id.
 */
const queuedItemSchema = z.object({
  id: itemIdSchema,
  plugin: z.string(),
  title: z.string().optional(),
  path: z.string(),
  thumbnail: z.boolean(),
  downloading: z.boolean(),
});

/**
 * How far an item that is downloading has got, as the slice `transfers` holds it: the bytes its stream received, of
 * those its response told, if it told; for an item of several streams, how many of them are downloaded, of how many;
 * for an HLS stream, how many of its segments are, of how many; and once its streams are put together, the share of
 * the result written, if it is known.
 */
export const transferSchema = z.object({
  id: itemIdSchema,
  received: z.number(),
  total: z.number().nullable(),
  streams: z.object({ done: z.number(), count: z.number() }).optional(),
  segments: z.object({ done: z.number(), count: z.number() }).optional(),
  assembly: z.object({ fraction: z.number().nullable() }).optional(),
});

/** A page of the download queue, in the order the items were queued. */
export const queuePageSchema = z.array(queuedItemSchema);

/** An item of the history, over, as a page of the history holds it: how and when it ended. */
const historyItemSchema = z.object({
  id: itemIdSchema,
  plugin: z.string(),
  title: z.string().optional(),
  path: z.string(),
  thumbnail: z.boolean(),
  endedAt: z.number(),
  ending: endingSchema,
});

/** A page of the history, the last to end first. */
export const historyPageSchema = z.array(historyItemSchema);

/** The argument of a call for a page of the queue or of the history: its number, from 0. */
export const downloadsPageSchema = z.strictObject({ page: z.number().int().nonnegative() });

/** The downloads panel as the interface shows it: whether it is open, and the height the user gave it, if they did. */
export const downloadsPanelSchema = z.object({ open: z.boolean(), height: z.number().int().positive().nullable() });

/** The argument of a call that opens, closes or resizes the downloads panel: what changes of it. */
export const downloadsPanelChangeSchema = z.strictObject({
  open: z.boolean().optional(),
  height: z.number().int().positive().optional(),
});

/** The argument of a call about one download item. */
export const downloadItemSchema = z.strictObject({ id: itemIdSchema });

export type QueuedItem = z.output<typeof queuedItemSchema>;
export type Transfer = z.output<typeof transferSchema>;
export type HistoryItem = z.output<typeof historyItemSchema>;
export type DownloadsPanel = z.output<typeof downloadsPanelSchema>;
export type DownloadsPanelChange = z.output<typeof downloadsPanelChangeSchema>;
