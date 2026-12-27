import type { DatabaseSync } from 'node:sqlite';
import type { Setting, SettingsValues } from '@wissel/sdk';
import { MAX_SETTING_TEXT_LENGTH, settingValueSchema } from '@wissel/sdk/schemas';

import type { Plugins } from '../plugins';

type SettingValue = SettingsValues[string];

/** A field of a plugin's settings form: its texts in the user's language, its current value and its limits. */
export type SettingsField = { key: string; label: string; description?: string } & (
  | { type: 'text'; value: string; maxLength: number }
  | { type: 'number'; value: number; min?: number; max?: number; integer: boolean }
  | { type: 'toggle'; value: boolean }
  | { type: 'choice'; value: string; options: { value: string; label: string }[] }
);

/**
 * What came of saving the value of a setting: it is saved; the setting does not take it; or there is no such setting
 * to save it for, since the plugin is gone, its files do not pass the check or its manifest no longer declares it.
 */
export type SettingSave = 'saved' | 'invalid' | 'unavailable';

/**
 * The values the user saves for the settings the plugins declare. A value saved counts while the plugin's current
 * manifest declares its setting and the setting takes it; otherwise the setting has its default, and the value stays
 * saved, to count again once the manifest declares a setting under its key that takes it, as an update rolled back
 * does.
 */
export interface Settings {
  /**
   * The value of every setting the plugin `plugin` declares, by key (`ctx.settings.get`): the value saved, or the
   * setting's default. A plugin that declares none, or whose files do not pass the check, has none.
   */
  values(plugin: string): SettingsValues;
  /**
   * The fields of the settings form of the plugin `plugin`, in the order its manifest declares them, with their current
   * values; `undefined` while its files do not pass the check or declare no settings.
   */
  form(plugin: string): SettingsField[] | undefined;
  /** Saves `value` as the value of the setting `key` of the plugin `plugin`, if the setting takes it. */
  set(plugin: string, key: string, value: SettingValue): SettingSave;
  /** Deletes every value saved for the plugin `plugin`, those its settings no longer take included. */
  reset(plugin: string): void;
}

export interface SettingsOptions {
  database: DatabaseSync;
  plugins: Pick<Plugins, 'settings'>;
}

/** Keeps the values of the plugins' settings in `database`, each call in one statement that writes. */
export function createSettings({ database, plugins }: SettingsOptions): Settings {
  return {
    values(plugin) {
      const settings = plugins.settings(plugin)?.settings ?? [];
      const saved = savedValues(database, plugin);

      return Object.fromEntries(settings.map((setting) => [setting.key, valueOf(setting, saved)]));
    },
    form(plugin) {
      const declared = plugins.settings(plugin);

      if (!declared || declared.settings.length === 0) {
        return undefined;
      }

      const saved = savedValues(database, plugin);

      return declared.settings.map((setting) => fieldOf(setting, valueOf(setting, saved), declared.text));
    },
    set(plugin, key, value) {
      const setting = plugins.settings(plugin)?.settings.find((candidate) => candidate.key === key);

      if (!setting) {
        return 'unavailable';
      }

      if (!settingValueSchema(setting).safeParse(value).success) {
        return 'invalid';
      }

      database
        .prepare(
          `INSERT INTO plugin_settings (plugin_id, key, value) VALUES (:plugin, :key, :value)
           ON CONFLICT (plugin_id, key) DO UPDATE SET value = excluded.value`
        )
        .run({ plugin, key, value: JSON.stringify(value) });

      return 'saved';
    },
    reset(plugin) {
      database.prepare('DELETE FROM plugin_settings WHERE plugin_id = :plugin').run({ plugin });
    },
  };
}

/** The values saved for the settings of the plugin `plugin`, by key, as they were saved. */
function savedValues(database: DatabaseSync, plugin: string): Map<string, unknown> {
  const rows = database
    .prepare('SELECT key, value FROM plugin_settings WHERE plugin_id = :plugin')
    .all({ plugin }) as unknown as { key: string; value: string }[];

  return new Map(rows.map((row) => [row.key, JSON.parse(row.value)]));
}

/** The value of `setting`: the one in `saved` under its key if the setting takes it, its default otherwise. */
function valueOf(setting: Setting, saved: ReadonlyMap<string, unknown>): SettingValue {
  const parsed = settingValueSchema(setting).safeParse(saved.get(setting.key));

  return parsed.success ? parsed.data : setting.default;
}

/** The field of the form that shows `setting` with `value`, its texts given by `text`. */
function fieldOf(setting: Setting, value: SettingValue, text: (ref: string) => string): SettingsField {
  const texts = {
    key: setting.key,
    label: text(setting.label),
    ...(setting.description !== undefined && { description: text(setting.description) }),
  };

  // `value` is the setting's default or a value its schema took, so it is of the setting's type.
  if (setting.type === 'text') {
    return { ...texts, type: 'text', value: value as string, maxLength: MAX_SETTING_TEXT_LENGTH };
  }

  if (setting.type === 'number') {
    const { min, max, integer } = setting;

    return {
      ...texts,
      type: 'number',
      value: value as number,
      ...(min !== undefined && { min }),
      ...(max !== undefined && { max }),
      integer,
    };
  }

  if (setting.type === 'toggle') {
    return { ...texts, type: 'toggle', value: value as boolean };
  }

  const options = setting.options.map((option) => ({ value: option.value, label: text(option.label) }));

  return { ...texts, type: 'choice', value: value as string, options };
}
