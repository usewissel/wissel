import * as z from 'zod';

/** The key of a value in the plugin's storage. */
export const storageKeySchema = z.string().min(1);

/** A value the plugin keeps in its storage: JSON, so it reads back as it was written. */
export const jsonValueSchema = z.json();

export type JsonValue = z.infer<typeof jsonValueSchema>;
