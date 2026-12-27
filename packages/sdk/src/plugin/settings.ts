/**
 * A text of a plugin's settings, such as a label: in the plugin's default language alone, or by language tag in every
 * language the plugin has, its default language among them.
 */
export type SettingText = string | Readonly<Record<string, string>>;

/**
 * A setting as its author describes it in code: a field of the manifest's settings, with its texts in place of the
 * keys that refer to them.
 */
export type SettingDefinition = { label: SettingText; description?: SettingText } & (
  | { type: 'text'; default: string }
  | { type: 'number'; default: number; min?: number; max?: number; integer?: boolean }
  | { type: 'toggle'; default: boolean }
  | { type: 'choice'; options: readonly { value: string; label: SettingText }[]; default: string }
);

/** A plugin's settings as its author describes them in code, by key, in the order the host draws them. */
export type SettingsDefinition = Readonly<Record<string, SettingDefinition>>;

/**
 * The values of the settings `D` describes, by key, as `ctx.settings.get()` gives them: a text, a number, a toggle's
 * boolean, or the value of one of a choice's options. `definePlugin` takes it as the type of the plugin's settings.
 */
export type SettingsValuesOf<D extends SettingsDefinition> = { -readonly [Key in keyof D]: SettingValueOf<D[Key]> };

type SettingValueOf<S extends SettingDefinition> = S extends { type: 'choice'; options: readonly { value: infer V }[] }
  ? V
  : S extends { type: 'text' }
    ? string
    : S extends { type: 'number' }
      ? number
      : boolean;

/**
 * Describes a plugin's settings in code, with their texts, and gives the description back as it is, its values of
 * choices kept as they are written, so that `SettingsValuesOf` takes from it the type of the settings for
 * `definePlugin`. The plugin's code needs only that type, and imports the description with `import type`.
 */
export function defineSettings<const D extends SettingsDefinition>(definition: D): D {
  return definition;
}
