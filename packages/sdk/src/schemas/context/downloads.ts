import * as z from 'zod';

import { httpUrlSchema, relativePathSchema } from '../common.js';

import { headersSchema } from './http.js';

/** The plugin's own identifier for what it downloads, such as the id the source gives it. */
export const itemKeySchema = z.string().min(1);

/** A file the host downloads in the plugin's session: a plain file, or an HLS media playlist (ADR-0019). */
export const streamSchema = z.strictObject({
  url: httpUrlSchema,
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
  title: z.string().min(1).optional(),
  thumbnail: httpUrlSchema.optional(),
});

export type Stream = z.infer<typeof streamSchema>;

export type DownloadRequest = z.infer<typeof downloadRequestSchema>;
