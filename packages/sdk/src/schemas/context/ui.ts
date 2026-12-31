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

/** A variant offered in the picker of several (`ctx.ui.chooseMany`): a variant, and whether it is checked at first. */
export const chooseManyOptionSchema = choiceOptionSchema.extend({ checked: z.boolean().optional() });

/** The title of a picker. */
const pickerTitleSchema = z.string().max(300).optional();

/** The options of a picker, of `option`: at most 100, a choice among more belonging on the plugin's own screen. */
function pickerOptionsSchema<Option extends typeof choiceOptionSchema | typeof chooseManyOptionSchema>(option: Option) {
  return z
    .array(option)
    .min(1)
    .max(100)
    .superRefine((options, ctx) => {
      addRepeatIssues(
        options.map((candidate) => candidate.id),
        ctx,
        (index) => [index, 'id']
      );
    });
}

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
  title: pickerTitleSchema,
  options: pickerOptionsSchema(choiceOptionSchema),
  rememberAs: rememberAsSchema.optional(),
});

/** The host's answer: the id of the option the user chose, or `null` if the picker was dismissed. */
export const chooseResultSchema = z.strictObject({ id: z.string().min(1) }).nullable();

/**
 * What the plugin asks the user to check any of (`ctx.ui.chooseMany`), the options it marks `checked` checked at
 * first. The host never remembers the answer, so the request names no question.
 */
export const chooseManyRequestSchema = z.strictObject({
  title: pickerTitleSchema,
  options: pickerOptionsSchema(chooseManyOptionSchema),
});

/**
 * The host's answer to a picker of several: the ids of the options the user checked, in the order of the options,
 * none when the user confirmed none, or `null` if the picker was dismissed.
 */
export const chooseManyResultSchema = z.strictObject({ ids: z.array(z.string().min(1)).max(100) }).nullable();

/**
 * The sign-in page a plugin asks the user to sign in on (`ctx.ui.signIn`): one of the pages its manifest declares, which
 * the host tells, or none, for the first of them.
 */
export const signInPageSchema = httpsUrlSchema.optional();

export type ChoiceOption = z.infer<typeof choiceOptionSchema>;

/** What the host receives when a plugin asks the user to choose: only what the picker shows. */
export type ChooseRequestData = z.infer<typeof chooseRequestSchema>;

export type ChooseManyOption = z.infer<typeof chooseManyOptionSchema>;

/** What the host receives when a plugin asks the user to check any of its options: only what the picker shows. */
export type ChooseManyRequestData = z.infer<typeof chooseManyRequestSchema>;
