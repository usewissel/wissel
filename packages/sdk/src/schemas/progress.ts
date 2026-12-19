import * as z from 'zod';

/** How far the current call has got, from 0 to 1 (`ctx.progress`). */
export const progressSchema = z.strictObject({
  fraction: z.number().min(0).max(1),
});

export type Progress = z.infer<typeof progressSchema>;
