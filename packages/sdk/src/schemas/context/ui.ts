import * as z from 'zod';

import { addRepeatIssues, httpsUrlSchema, httpUrlSchema } from '../common.js';

/**
 * A variant offered in the picker. Its id is unique among the options and names the same variant from one link to
 * the next, so that the host can remember a choice. The thumbnail is fetched by the host in the plugin's session.
 */
export const choiceOptionSchema = z.strictObject({
  id: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
  details: z.string().max(500).optional(),
  size: z.int().nonnegative().optional(),
  thumbnail: httpUrlSchema.max(8192).optional(),
});

/**
 * The question a picker asks, under which the host remembers the user's answer for the plugin, such as `quality`:
 * lower-case Latin letters, digits and `-`. It names the question, the same from one link to the next, never a thing
 * a link leads to, such as an item's id.
 */
const rememberAsSchema = z
  .string()
  .max(64)
  .regex(/^[a-z0-9-]+$/);

/**
 * What the plugin asks the user to choose from, one option at a time (`ctx.ui.choose`): at most 100 options, a choice
 * among more belonging on the plugin's own screen. Only a request with `rememberAs` lets the user have the host
 * remember the answer, and the host then may answer it without showing anything.
 */
export const chooseRequestSchema = z.strictObject({
  title: z.string().max(300).optional(),
  options: z
    .array(choiceOptionSchema)
    .min(1)
    .max(100)
    .superRefine((options, ctx) => {
      addRepeatIssues(
        options.map((option) => option.id),
        ctx,
        (index) => [index, 'id']
      );
    }),
  rememberAs: rememberAsSchema.optional(),
});

/** The host's answer: the id of the option the user chose, or `null` if the picker was dismissed. */
export const chooseResultSchema = z.strictObject({ id: z.string().min(1) }).nullable();

/**
 * The sign-in page a plugin asks the user to sign in on (`ctx.ui.signIn`): one of the pages its manifest declares, which
 * the host tells, or none, for the first of them.
 */
export const signInPageSchema = httpsUrlSchema.optional();

export type ChoiceOption = z.infer<typeof choiceOptionSchema>;

/** What the host receives when a plugin asks the user to choose: only what the picker shows. */
export type ChooseRequestData = z.infer<typeof chooseRequestSchema>;
