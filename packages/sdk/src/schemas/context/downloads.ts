import * as z from 'zod';

import { httpUrlSchema, relativePathSchema } from '../common.js';

import { headersSchema } from './http.js';

/**
 * The most downloads of a plugin the host's queue holds that are not over yet: a plugin that queues one more is
 * refused as `too-large`.
 */
export const MAX_QUEUED_DOWNLOADS = 10_000;

/** The plugin's own identifier for what it downloads, such as the id the source gives it. */
export const itemKeySchema = z.string().min(1).max(200);

/** The item keys a plugin asks the history about at once (`ctx.downloads.downloaded`): at most 1000. */
export const itemKeysSchema = z.array(itemKeySchema).max(1000);

/**
 * The extensions of the containers the host puts the streams of a download together in, as they are, with nothing
 * re-encoded: MP4, MPEG-4 audio, QuickTime, Matroska, WebM and MPEG-TS.
 */
export const CONTAINER_EXTENSIONS = ['.mp4', '.m4a', '.mov', '.mkv', '.webm', '.ts'] as const;

/** A file the host downloads in the plugin's session: a plain file, or an HLS media playlist (ADR-0019). */
export const streamSchema = z.strictObject({
  url: httpUrlSchema.max(8192),
  headers: headersSchema.optional(),
  kind: z.enum(['file', 'hls']).optional(),
});

/**
 * What a plugin passes to the host to queue a download (`ctx.downloads.enqueue`): one to four streams. One plain file
 * is saved as it comes. Several streams, or an HLS stream, are put together in one file, in the container the path's
 * extension names, one of `CONTAINER_EXTENSIONS` in any case.
 */
export const downloadRequestSchema = z
  .strictObject({
    streams: z.array(streamSchema).min(1).max(4),
    path: relativePathSchema,
    key: itemKeySchema.optional(),
    title: z.string().min(1).max(300).optional(),
    thumbnail: httpUrlSchema.max(8192).optional(),
  })
  .superRefine((request, ctx) => {
    const together = request.streams.length > 1 || request.streams.some((stream) => stream.kind === 'hls');

    if (together && containerExtension(request.path) === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: `Several streams, or an HLS stream, are put together in a file ending with ${CONTAINER_EXTENSIONS.join(', ')}`,
        path: ['path'],
      });
    }
  });

/** The extension of the name at the end of `path`, in lower case, if it names a container of `CONTAINER_EXTENSIONS`. */
export function containerExtension(path: string): ContainerExtension | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');

  if (dot === -1) {
    return undefined;
  }

  const extension = name.slice(dot).toLowerCase();

  return CONTAINER_EXTENSIONS.find((container) => container === extension);
}

export type Stream = z.infer<typeof streamSchema>;

export type DownloadRequest = z.infer<typeof downloadRequestSchema>;

export type ContainerExtension = (typeof CONTAINER_EXTENSIONS)[number];
