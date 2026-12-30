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

/** The item keys a plugin asks the history about at once (`ctx.downloads.downloaded`, `states`): at most 1000. */
export const itemKeysSchema = z.array(itemKeySchema).max(1000);

/**
 * What the host knows of an item key of a plugin (`ctx.downloads.states`): whether an item of the plugin under the key
 * is in the queue now, waiting or downloading; whether one ever finished; and how the last of them to end ended, if
 * one has: finished, failed, cancelled by the user, or stopped.
 */
export const keyStateSchema = z.strictObject({
  key: itemKeySchema,
  queued: z.boolean(),
  downloaded: z.boolean(),
  ended: z.enum(['finished', 'failed', 'cancelled', 'stopped']).optional(),
});

/** What the host knows of each item key a plugin asks about at once, in the order it asked. */
export const keyStatesSchema = z.array(keyStateSchema).max(1000);

/**
 * The extensions of the containers the host writes a download in with ffmpeg, its streams copied as they are, with
 * nothing re-encoded: MP4, MPEG-4 audio, QuickTime, Matroska, WebM, MPEG-TS and MP3.
 */
export const CONTAINER_EXTENSIONS = ['.mp4', '.m4a', '.mov', '.mkv', '.webm', '.ts', '.mp3'] as const;

/** The containers ffmpeg writes every tag of a download in. */
const TAGGED_CONTAINERS: readonly ContainerExtension[] = ['.mp3', '.m4a', '.mp4', '.mkv', '.webm'];

/** The containers ffmpeg writes the cover of a download in. */
const COVERED_CONTAINERS: readonly ContainerExtension[] = ['.mp3', '.m4a'];

/** The most bytes the cover of a download holds: 16 MiB. */
export const MAX_COVER_BYTES = 16 * 2 ** 20;

/** The most pixels a side of the cover of a download has. */
export const MAX_COVER_SIDE = 8192;

/** The most a track or disc number of a download's tags, and how many there are, may be: what MP4 keeps in 16 bits. */
const MAX_TAG_POSITION = 65_535;

/** A file the host downloads in the plugin's session: a plain file, or an HLS media playlist (ADR-0019). */
export const streamSchema = z.strictObject({
  url: httpUrlSchema.max(8192),
  headers: headersSchema.optional(),
  kind: z.enum(['file', 'hls']).optional(),
});

/**
 * The text of a tag of a download: from 1 to 300 characters, with no control character, NUL among them, and no lone
 * surrogate, which text encoded in UTF-8 cannot keep.
 */
const tagTextSchema = z
  .string()
  .min(1)
  .max(300)
  .refine((text) => !/[\p{Cc}\p{Cs}]/u.test(text), 'A tag holds no control character or lone surrogate');

/** The number of a track or a disc, from 1, and how many there are, if that is known. */
const tagPositionSchema = z.strictObject({
  number: z.int().min(1).max(MAX_TAG_POSITION),
  total: z.int().min(1).max(MAX_TAG_POSITION).optional(),
});

/**
 * The tags a download's file is to carry in place of those of its source: at least one of them. A date is a year,
 * `YYYY`, or a day of the calendar, `YYYY-MM-DD`.
 */
const downloadTagsSchema = z
  .strictObject({
    title: tagTextSchema.optional(),
    artist: tagTextSchema.optional(),
    album: tagTextSchema.optional(),
    albumArtist: tagTextSchema.optional(),
    track: tagPositionSchema.optional(),
    disc: tagPositionSchema.optional(),
    date: z
      .union([z.string().regex(/^\d{4}$/), z.iso.date()], {
        error: 'A date is a year, YYYY, or a day of the calendar, YYYY-MM-DD',
      })
      .optional(),
    genre: tagTextSchema.optional(),
    comment: tagTextSchema.optional(),
  })
  .refine((tags) => Object.values(tags).some((tag) => tag !== undefined), 'Tags hold at least one tag');

/**
 * What a plugin passes to the host to queue a download (`ctx.downloads.enqueue`): one to four streams, and the tags
 * and the cover of its file, if it gives them. One plain file with neither is saved as it comes. Several streams, an
 * HLS stream, or tags or a cover, go through ffmpeg into one file, in the container the path's extension names, one
 * of `CONTAINER_EXTENSIONS` in any case: an MP3 holds one stream; tags go into MP3, MPEG-4 audio, MP4, Matroska and
 * WebM; a cover, an address of an image, into MP3 and MPEG-4 audio.
 */
export const downloadRequestSchema = z
  .strictObject({
    streams: z.array(streamSchema).min(1).max(4),
    path: relativePathSchema,
    key: itemKeySchema.optional(),
    title: z.string().min(1).max(300).optional(),
    thumbnail: httpUrlSchema.max(8192).optional(),
    tags: downloadTagsSchema.optional(),
    cover: httpUrlSchema.max(8192).optional(),
  })
  .superRefine((request, ctx) => {
    const container = containerExtension(request.path);
    const together = request.streams.length > 1 || request.streams.some((stream) => stream.kind === 'hls');

    if (together && container === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: `Several streams, or an HLS stream, are put together in a file ending with ${CONTAINER_EXTENSIONS.join(', ')}`,
        path: ['path'],
      });
    }

    if (container === '.mp3' && request.streams.length > 1) {
      ctx.addIssue({ code: 'custom', message: 'An MP3 file holds one stream', path: ['streams'] });
    }

    if (request.tags !== undefined && !TAGGED_CONTAINERS.some((tagged) => tagged === container)) {
      ctx.addIssue({
        code: 'custom',
        message: `Tags are written into a file ending with ${TAGGED_CONTAINERS.join(', ')}`,
        path: ['path'],
      });
    }

    if (request.cover !== undefined && !COVERED_CONTAINERS.some((covered) => covered === container)) {
      ctx.addIssue({
        code: 'custom',
        message: `A cover is written into a file ending with ${COVERED_CONTAINERS.join(', ')}`,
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

export type DownloadTags = z.infer<typeof downloadTagsSchema>;

export type KeyState = z.infer<typeof keyStateSchema>;

export type ContainerExtension = (typeof CONTAINER_EXTENSIONS)[number];
