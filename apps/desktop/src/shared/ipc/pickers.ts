import * as z from 'zod';

/** An option of an open picker, as the interface shows it: whether it has a thumbnail, never the thumbnail's address. */
const shownOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  details: z.string().optional(),
  /** In bytes. */
  size: z.number().optional(),
  thumbnail: z.boolean(),
});

/** An option of an open picker of several, as the interface shows it, with whether it is checked at first. */
const shownManyOptionSchema = shownOptionSchema.extend({ checked: z.boolean() });

/** What every open picker holds: its token, the plugin that asks, and its title. */
const pickerSchema = z.object({
  token: z.string(),
  plugin: z.string(),
  title: z.string().optional(),
});

/**
 * A picker open in the host's interface, as the slice `pickers` of the mirrored state holds it, in the order the plugins
 * asked for them: the plugin that asks, its title and options, and of a picker of one option, whether the user can
 * have the host remember the answer, and whether an answer is remembered though it is not among the options; the host
 * never remembers the answer to a picker of several. Its token names it in the answer and in the addresses of its
 * thumbnails.
 */
export const openPickerSchema = z.discriminatedUnion('kind', [
  pickerSchema.extend({
    kind: z.literal('one'),
    options: z.array(shownOptionSchema),
    canRemember: z.boolean(),
    remembered: z.boolean(),
  }),
  pickerSchema.extend({
    kind: z.literal('many'),
    options: z.array(shownManyOptionSchema),
  }),
]);

/**
 * An answer the user asked the picker to remember for a plugin, as the slice `remembered` holds it, in the order they
 * were first remembered: the question it is remembered under, and the option chosen with its label at the time.
 */
export const rememberedChoiceSchema = z.object({
  plugin: z.string(),
  rememberAs: z.string(),
  optionId: z.string(),
  label: z.string(),
});

export type OpenPicker = z.output<typeof openPickerSchema>;
export type RememberedChoice = z.output<typeof rememberedChoiceSchema>;
