import * as z from 'zod';

import { addRepeatIssues, httpUrlSchema } from '../common.js';

/**
 * A variant offered in the picker. Its id is unique among the options and names the same variant from one link to
 * the next, so that the host can remember a choice. The thumbnail is fetched by the host in the plugin's session.
 */
export const choiceOptionSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  details: z.string().optional(),
  size: z.int().nonnegative().optional(),
  thumbnail: httpUrlSchema.optional(),
});

/** What the plugin asks the user to choose from, one option at a time (`ctx.ui.choose`). */
export const chooseRequestSchema = z.strictObject({
  title: z.string().optional(),
  options: z
    .array(choiceOptionSchema)
    .min(1)
    .superRefine((options, ctx) => {
      addRepeatIssues(
        options.map((option) => option.id),
        ctx,
        (index) => [index, 'id']
      );
    }),
});

/** The host's answer: the id of the option the user chose, or `null` if the picker was dismissed. */
export const chooseResultSchema = z.strictObject({ id: z.string().min(1) }).nullable();

export type ChoiceOption = z.infer<typeof choiceOptionSchema>;

/** What the host receives when a plugin asks the user to choose: only what the picker shows. */
export type ChooseRequestData = z.infer<typeof chooseRequestSchema>;
