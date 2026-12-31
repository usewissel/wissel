import * as z from 'zod';

import type { HostErrorData } from '../../plugin/host-error.js';
import { settingsValuesSchema } from '../manifest/settings.js';

import { downloadRequestSchema, itemKeysSchema, keyStatesSchema } from './downloads.js';
import { fileWriteSchema } from './files.js';
import { httpRequestSchema, httpResponseSchema } from './http.js';
import { progressSchema } from './progress.js';
import { jsonValueSchema, storageKeySchema, storageValueSchema } from './storage.js';
import {
  chooseManyRequestSchema,
  chooseManyResultSchema,
  chooseRequestSchema,
  chooseResultSchema,
  signInPageSchema,
} from './ui.js';

/**
 * The calls a plugin makes through its context, by their names under `ctx`: the schema of each call's arguments and
 * of its result. A call of one argument passes that argument; a call of several passes an object of them by name; a
 * call of none passes `undefined`. `progress` has no result: a report that does not parse is dropped.
 */
export const contextCalls = {
  progress: { args: progressSchema, result: z.void() },
  'http.request': { args: httpRequestSchema, result: httpResponseSchema },
  'ui.choose': { args: chooseRequestSchema, result: chooseResultSchema },
  'ui.chooseMany': { args: chooseManyRequestSchema, result: chooseManyResultSchema },
  'ui.signIn': { args: signInPageSchema, result: z.void() },
  'downloads.enqueue': { args: downloadRequestSchema, result: z.void() },
  'downloads.downloaded': { args: itemKeysSchema, result: itemKeysSchema },
  'downloads.states': { args: itemKeysSchema, result: keyStatesSchema },
  'files.write': { args: fileWriteSchema, result: z.void() },
  'storage.get': { args: storageKeySchema, result: jsonValueSchema.optional() },
  'storage.set': { args: z.strictObject({ key: storageKeySchema, value: storageValueSchema }), result: z.void() },
  'storage.delete': { args: storageKeySchema, result: z.void() },
  'storage.keys': { args: z.undefined(), result: z.array(storageKeySchema) },
  'settings.get': { args: z.undefined(), result: settingsValuesSchema },
} satisfies Record<string, { args: z.ZodType; result: z.ZodType }>;

export type ContextCallName = keyof typeof contextCalls;

/** The arguments of the call `Name` as they parse. */
export type ContextCallArgs<Name extends ContextCallName> = z.output<(typeof contextCalls)[Name]['args']>;

/** What the host answers the call `Name` with. */
export type ContextCallResult<Name extends ContextCallName> = z.output<(typeof contextCalls)[Name]['result']>;

/** A call of the context whose arguments parse, by its name. */
export type ContextCall<Name extends ContextCallName = ContextCallName> = {
  [N in Name]: { name: N; args: ContextCallArgs<N> };
}[Name];

/** A call parsed: the call with its arguments as they parse, or the refusal of a call that does not. */
export type ContextCallParse<Name extends ContextCallName = ContextCallName> =
  { ok: true; call: ContextCall<Name> } | { ok: false; error: HostErrorData };

/**
 * Parses a call of the context named `name` with the arguments `args` against its schema in `contextCalls`, the way
 * the host parses every call a plugin makes. A call the table does not name, and arguments that do not parse, are
 * refused as `invalid`, with the issues of the arguments.
 */
export function parseContextCall<Name extends ContextCallName>(name: Name, args: unknown): ContextCallParse<Name>;
export function parseContextCall(name: string, args: unknown): ContextCallParse;
export function parseContextCall(name: string, args: unknown): ContextCallParse {
  if (!Object.hasOwn(contextCalls, name)) {
    return { ok: false, error: { code: 'invalid', message: `ctx.${name} is not a call of the context` } };
  }

  const callName = name as ContextCallName;
  const parsed = contextCalls[callName].args.safeParse(args);

  if (!parsed.success) {
    return { ok: false, error: refusal(callName, parsed.error) };
  }

  return { ok: true, call: { name: callName, args: parsed.data } as ContextCall };
}

function refusal(name: ContextCallName, error: z.ZodError): HostErrorData {
  return {
    code: 'invalid',
    message: `ctx.${name} was refused:\n${z.prettifyError(error)}`,
    issues: error.issues.map((issue) => ({
      path: issue.path.map((key) => (typeof key === 'symbol' ? String(key) : key)),
      message: issue.message,
    })),
  };
}
