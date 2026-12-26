import * as z from 'zod';

/** The number of a download item, which names it in the calls about it and in the address of its thumbnail. */
const itemIdSchema = z.number().int().positive();

/**
 * Why a download item failed, and what happened, as the main process tells it: its request was refused as outside the
 * plugin's sites (`forbidden`) or failed on the way (`network`); the site answered with a status the download does not
 * take (`status`); the file could not be written or saved (`file`), with the system's code for why, if it gave one; the
 * playlist of an HLS stream is not one the host downloads (`playlist`): a master playlist, a live one, one encrypted
 * otherwise than the host decrypts, one it cannot read, or one too large; or its streams could not be put together
 * (`ffmpeg`), as ffmpeg was not there to run or failed.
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
  z.object({ kind: z.literal('ffmpeg'), reason: z.enum(['missing', 'failed']), message: z.string() }),
]);

/**
 * How a download item ended: finished, saved at a path relative to its plugin's download folder; failed; cancelled by
 * the user; or stopped, as its plugin could no longer run or the app quit before it was over.
 */
const endingSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('finished'), savedPath: z.string(), size: z.number() }),
  z.object({ kind: z.literal('failed'), failure: failureSchema }),
  z.object({ kind: z.literal('cancelled') }),
  z.object({ kind: z.literal('stopped'), reason: z.enum(['plugin', 'quit']) }),
]);

/**
 * An item of the download queue, not over yet, as the slice `downloads` holds it, in the order they were queued: the
 * plugin that queued it, what to show for it, the path the plugin asked for, and whether it is downloading rather than
 * waiting for its turn. Its thumbnail, if it has one, is at `downloadThumbnailUrl` with its id.
 */
export const queuedItemSchema = z.object({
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

/** Where a page of the history starts: after the item `id`, which ended at `endedAt`. */
export const historyCursorSchema = z.strictObject({
  endedAt: z.number().int().nonnegative(),
  id: itemIdSchema,
});

/** A page of the history, the last to end first, and where the next page starts, or `null` past the last. */
export const historyPageSchema = z.object({
  items: z.array(historyItemSchema),
  next: historyCursorSchema.nullable(),
});

/** The argument of a call about one download item. */
export const downloadItemSchema = z.strictObject({ id: itemIdSchema });

export type QueuedItem = z.output<typeof queuedItemSchema>;
export type Transfer = z.output<typeof transferSchema>;
export type HistoryItem = z.output<typeof historyItemSchema>;
export type HistoryCursor = z.output<typeof historyCursorSchema>;
