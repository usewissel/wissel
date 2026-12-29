import * as z from 'zod';

/**
 * A plugin's request that the user sign in, as the slice `signIns` of the mirrored state holds it, in the order the
 * plugins made them: the plugin that asks and the sign-in page it asks for. Its token names it to `sign-in:skip`.
 */
export const signInRequestSchema = z.object({ token: z.string(), plugin: z.string(), page: z.string() });

export type SignInRequest = z.output<typeof signInRequestSchema>;
