import * as z from 'zod';

import { relativePathSchema } from '../common.js';

/** The most a file the plugin writes holds, in bytes of UTF-8: 16 MiB. */
export const MAX_FILE_BYTES = 16 * 2 ** 20;

const encoder = new TextEncoder();

/**
 * A text file a plugin asks the host to write in its download folder (`ctx.files.write`): its path in the folder, and
 * its content, which holds at most `MAX_FILE_BYTES` once encoded in UTF-8.
 */
export const fileWriteSchema = z.strictObject({
  path: relativePathSchema,
  content: z
    .string()
    .refine((content) => encoder.encode(content).byteLength <= MAX_FILE_BYTES, 'A file holds at most 16 MiB of text'),
});
