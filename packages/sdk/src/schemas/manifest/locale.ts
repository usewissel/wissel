import * as z from 'zod';

const TEXT_KEY = '[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*';

/** A language tag in its canonical case, which is also the name of the plugin's locale file: `en`, `pt-BR`, `zh-Hant`. */
export const localeTagSchema = z.string().regex(/^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/);

/** The key of a text in a plugin's locale files, such as `settings.quality`. */
export const textKeySchema = z.string().regex(new RegExp(`^${TEXT_KEY}$`));

/** A reference from the manifest to a text in the plugin's locale files: its key between percent signs, `%name%`. */
export const textRefSchema = z.string().regex(new RegExp(`^%${TEXT_KEY}%$`));

/** A plugin's locale file: the texts of one language, by key. */
export const localeFileSchema = z.record(textKeySchema, z.string().min(1));

export type LocaleFile = z.infer<typeof localeFileSchema>;
