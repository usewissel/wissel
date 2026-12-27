import * as z from 'zod';

const fieldShape = { key: z.string(), label: z.string(), description: z.string().optional() };

/**
 * A field of a plugin's settings form, as `settings:form` gives them in the order the plugin's manifest declares them:
 * its key, its texts in the user's language, its current value, and the limits of the values it takes.
 */
export const settingsFieldSchema = z.discriminatedUnion('type', [
  z.object({ ...fieldShape, type: z.literal('text'), value: z.string(), maxLength: z.number() }),
  z.object({
    ...fieldShape,
    type: z.literal('number'),
    value: z.number(),
    min: z.number().optional(),
    max: z.number().optional(),
    integer: z.boolean(),
  }),
  z.object({ ...fieldShape, type: z.literal('toggle'), value: z.boolean() }),
  z.object({
    ...fieldShape,
    type: z.literal('choice'),
    value: z.string(),
    options: z.array(z.object({ value: z.string(), label: z.string() })),
  }),
]);

/** A value the interface saves for a setting, which the main process checks against the setting the plugin declares. */
export const settingValueSchema = z.union([z.string(), z.number(), z.boolean()]);

export type SettingsField = z.output<typeof settingsFieldSchema>;
