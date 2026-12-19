import * as z from 'zod';

import { addRepeatIssues } from '../common.js';

import { textRefSchema } from './locale.js';

const settingKeySchema = z.string().regex(/^[a-z][a-zA-Z0-9]*$/);

const fieldShape = {
  key: settingKeySchema,
  label: textRefSchema,
  description: textRefSchema.optional(),
};

const textSettingSchema = z.strictObject({
  ...fieldShape,
  type: z.literal('text'),
  default: z.string(),
});

const numberSettingSchema = z
  .strictObject({
    ...fieldShape,
    type: z.literal('number'),
    default: z.number(),
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .superRefine((setting, ctx) => {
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
    options: z.array(z.strictObject({ value: z.string().min(1), label: textRefSchema })).min(1),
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

export type Setting = z.infer<typeof settingSchema>;

export type SettingsValues = z.infer<typeof settingsValuesSchema>;
