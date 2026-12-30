import * as z from 'zod';

/** What a plugin threw, cut down to a length the interface can show. */
const thrownSchema = z.object({ name: z.string(), message: z.string() });

/**
 * A link handed to a plugin, and where its handling stands, as the slice `runs` of the mirrored state holds it: running,
 * with the progress the plugin last reported, if any, and whether the user asked to cancel it; finished, with the
 * summary the plugin gave, if it gave one; cancelled; failed, with what the plugin threw; or stopped by the host,
 * because the plugin changed, its sandbox went away, or its code did not load in time.
 */
export const runSchema = z.object({
  plugin: z.string(),
  url: z.string(),
  status: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('running'), progress: z.number().nullable(), cancelling: z.boolean() }),
    z.object({ kind: z.literal('finished'), summary: z.string().optional() }),
    z.object({ kind: z.literal('cancelled') }),
    z.object({ kind: z.literal('failed'), error: thrownSchema }),
    z.object({ kind: z.literal('stopped'), reason: z.enum(['changed', 'gone', 'timed-out']) }),
  ]),
});

export type Run = z.output<typeof runSchema>;
