import type { HostErrorData } from '@wissel/sdk';
import * as z from 'zod';

/** The id of a run of `handle` or of a call of the context, unique within one sandbox. */
const idSchema = z.int().nonnegative();

/** What a plugin threw, as the loader tells it. */
const thrownSchema = z.strictObject({ name: z.string(), message: z.string() });

/**
 * The messages a sandbox's loader sends the main process over the sandbox's port. The loader runs in the plugin's page,
 * where the plugin can rewrite it, so the main process parses every message against this schema before it acts on it,
 * and drops one that does not parse.
 */
export const sandboxMessageSchema = z.discriminatedUnion('type', [
  /** The plugin's code is loaded, and its default export has a `handle`. */
  z.strictObject({ type: z.literal('ready') }),
  /** The plugin's code could not be loaded, or exports no `handle`. */
  z.strictObject({ type: z.literal('load-failed'), error: thrownSchema }),
  /** The plugin calls the context in the run `run`; the main process answers with a `result` for `call`. */
  z.strictObject({ type: z.literal('call'), run: idSchema, call: idSchema, name: z.string(), args: z.unknown() }),
  /** The plugin reports progress in the run `run`, as it passed it, for the main process to parse. */
  z.strictObject({ type: z.literal('progress'), run: idSchema, progress: z.unknown() }),
  /** The plugin's `handle` returned in the run `run`, with the summary it resolved with, if it gave one. */
  z.strictObject({ type: z.literal('returned'), run: idSchema, summary: z.string().optional() }),
  /** The plugin's `handle` threw in the run `run`. */
  z.strictObject({ type: z.literal('threw'), run: idSchema, error: thrownSchema }),
]);

/** Why the host refused a call of the context, as data: a `HostError`, or an `AbortError` once the call's run is over. */
export type CallError = (HostErrorData & { name: 'HostError' }) | { name: 'AbortError'; message: string };

/** The messages the main process sends a sandbox's loader over the sandbox's port, described for their types. */
export const hostMessageSchema = z.union([
  /**
   * Runs the plugin's `handle` with `url` as the run `run`, its context giving the plugin's `texts` in the language
   * `locale`.
   */
  z.strictObject({
    type: z.literal('run'),
    run: idSchema,
    url: z.string(),
    locale: z.string(),
    texts: z.record(z.string(), z.string()),
  }),
  /** Cancels the run `run`: aborts its signal, and rejects its calls still waiting for an answer. */
  z.strictObject({ type: z.literal('cancel'), run: idSchema }),
  /** Answers the call `call` of the context with its result. */
  z.strictObject({ type: z.literal('result'), call: idSchema, ok: z.literal(true), value: z.unknown() }),
  /** Answers the call `call` of the context with its refusal. */
  z.strictObject({ type: z.literal('result'), call: idSchema, ok: z.literal(false), error: z.custom<CallError>() }),
]);

export type SandboxMessage = z.output<typeof sandboxMessageSchema>;
export type HostMessage = z.output<typeof hostMessageSchema>;
export type Thrown = z.output<typeof thrownSchema>;
