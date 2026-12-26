import * as z from 'zod';

import { httpUrlSchema, relativePathSchema } from '../common.js';

import { headersSchema } from './http.js';

/**
 * The most downloads of a plugin the host's queue holds that are not over yet: a plugin that queues one more is
 * refused as `too-large`.
 */
export const MAX_QUEUED_DOWNLOADS = 1000;

/** The plugin's own identifier for what it downloads, such as the id the source gives it. */
export const itemKeySchema = z.string().min(1).max(200);

/** The item keys a plugin asks the history about at once (`ctx.downloads.downloaded`): at most 1000. */
export const itemKeysSchema = z.array(itemKeySchema).max(1000);

/** A file the host downloads in the plugin's session: a plain file, or an HLS media playlist (ADR-0019). */
export const streamSchema = z.strictObject({
  url: httpUrlSchema.max(8192),
  headers: headersSchema.optional(),
  kind: z.enum(['file', 'hls']).optional(),
});

/**
 * What a plugin passes to the host to queue a download (`ctx.downloads.enqueue`). It holds exactly one stream:
 * merging several would need a post-processing step, which the contract does not offer.
 */
export const downloadRequestSchema = z.strictObject({
  streams: z.array(streamSchema).length(1),
  path: relativePathSchema,
  key: itemKeySchema.optional(),
  title: z.string().min(1).max(300).optional(),
  thumbnail: httpUrlSchema.max(8192).optional(),
});

export type Stream = z.infer<typeof streamSchema>;

export type DownloadRequest = z.infer<typeof downloadRequestSchema>;
