import * as z from 'zod';

import { addRepeatIssues } from '../common.js';

import { textRefSchema } from './locale.js';

/** The most characters the value of a text setting holds, its default included. */
export const MAX_SETTING_TEXT_LENGTH = 1000;

const settingKeySchema = z.string().regex(/^[a-z][a-zA-Z0-9]*$/);

/** The value of an option of a choice: letters, digits, `_` and `-`, at most 64 of them, as a segment of a text key is. */
const choiceValueSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** The limits of a number setting, as its issues name them. */
const LIMIT_NAMES = { default: 'default', min: 'minimum', max: 'maximum' } as const;

const fieldShape = {
  key: settingKeySchema,
  label: textRefSchema,
  description: textRefSchema.optional(),
};

const textSettingSchema = z.strictObject({
  ...fieldShape,
  type: z.literal('text'),
  default: z.string().max(MAX_SETTING_TEXT_LENGTH),
});

const numberSettingSchema = z
  .strictObject({
    ...fieldShape,
    type: z.literal('number'),
    default: z.number(),
    min: z.number().optional(),
    max: z.number().optional(),
    /** Whether the value is a safe integer; its default and limits are then safe integers too. */
    integer: z.boolean().default(false),
  })
  .superRefine((setting, ctx) => {
    if (setting.integer) {
      for (const limit of ['default', 'min', 'max'] as const) {
        const value = setting[limit];

        if (value !== undefined && !Number.isSafeInteger(value)) {
          ctx.addIssue({ code: 'custom', message: `The ${LIMIT_NAMES[limit]} is not a safe integer`, path: [limit] });
        }
      }
    }

    if (setting.min !== undefined && setting.max !== undefined && setting.min > setting.max) {
      ctx.addIssue({ code: 'custom', message: 'The minimum is greater than the maximum', path: ['min'] });
    }

    if (setting.min !== undefined && setting.default < setting.min) {
      ctx.addIssue({ code: 'custom', message: 'The default is less than the minimum', path: ['default'] });
    }

    if (setting.max !== undefined && setting.default > setting.max) {
      ctx.addIssue({ code: 'custom', message: 'The default is greater than the maximum', path: ['default'] });
    }
  });

const toggleSettingSchema = z.strictObject({
  ...fieldShape,
  type: z.literal('toggle'),
  default: z.boolean(),
});

const choiceSettingSchema = z
  .strictObject({
    ...fieldShape,
    type: z.literal('choice'),
    options: z.array(z.strictObject({ value: choiceValueSchema, label: textRefSchema })).min(1),
    default: z.string(),
  })
  .superRefine((setting, ctx) => {
    const values = setting.options.map((option) => option.value);

    addRepeatIssues(values, ctx, (index) => ['options', index, 'value']);

    if (!values.includes(setting.default)) {
      ctx.addIssue({ code: 'custom', message: 'The default is not one of the options', path: ['default'] });
    }
  });

/** A field of a plugin's settings, from which the host draws its form (ADR-0011). */
export const settingSchema = z.discriminatedUnion('type', [
  textSettingSchema,
  numberSettingSchema,
  toggleSettingSchema,
  choiceSettingSchema,
]);

/** A plugin's settings, in the order the host draws them. */
export const settingsSchema = z.array(settingSchema).superRefine((settings, ctx) => {
  addRepeatIssues(
    settings.map((setting) => setting.key),
    ctx,
    (index) => [index, 'key']
  );
});

/**
 * The values of a plugin's settings by key, as `ctx.settings.get()` gives them. The host checks them against a
 * schema it builds from the plugin's own settings; this one holds for any plugin.
 */
export const settingsValuesSchema = z.record(settingKeySchema, z.union([z.string(), z.number(), z.boolean()]));

/**
 * The schema of a value of `setting`, against which the host checks a value the user saves and a value it has stored
 * (ADR-0011): a text of at most `MAX_SETTING_TEXT_LENGTH` characters; a finite number within the setting's limits, and
 * a safe integer if the setting asks for a whole number; a boolean; or one of the values of the choice's options.
 */
export function settingValueSchema(setting: Setting): z.ZodType<SettingsValues[string]> {
  if (setting.type === 'text') {
    return z.string().max(MAX_SETTING_TEXT_LENGTH);
  }

  if (setting.type === 'number') {
    let schema: z.ZodNumber = setting.integer ? z.int() : z.number();

    if (setting.min !== undefined) {
      schema = schema.min(setting.min);
    }

    if (setting.max !== undefined) {
      schema = schema.max(setting.max);
    }

    return schema;
  }

  if (setting.type === 'toggle') {
    return z.boolean();
  }

  return z.literal(setting.options.map((option) => option.value));
}

export type Setting = z.infer<typeof settingSchema>;

export type SettingsValues = z.infer<typeof settingsValuesSchema>;
