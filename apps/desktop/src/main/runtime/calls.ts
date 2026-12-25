import { isHostError, isHostErrorCode } from '@wissel/sdk';
import { parseContextCall } from '@wissel/sdk/schemas';
import type { ContextCallArgs, ContextCallName, ContextCallResult } from '@wissel/sdk/schemas';

import type { CallError, HostMessage, SandboxMessage } from '../../shared/sandbox/messages';

/** A call of the context, as a sandbox sends it. */
export type CallMessage = Extract<SandboxMessage, { type: 'call' }>;

/** The answer to a call of the context, as the main process sends it. */
export type ResultMessage = Extract<HostMessage, { type: 'result' }>;

/**
 * The calls of the context the host carries out, by name. A handler resolves with the call's result, or rejects with a
 * `HostError` of a code the contract knows, which the plugin receives as it is; any other rejection reaches the plugin
 * as `internal`.
 */
export type CallHandlers = {
  [Name in ContextCallName]?: (args: ContextCallArgs<Name>) => Promise<ContextCallResult<Name>>;
};

/**
 * Answers `call`, a call of the context from a sandbox, checked before the host does anything with it: a call whose
 * run is no longer `live` is refused as aborted; one that does not parse against the contract's schema as `invalid`;
 * one the host has no handler for in `handlers` as `internal`, not available yet. Only a call that passes all of these
 * reaches its handler.
 */
export async function answerCall(call: CallMessage, live: boolean, handlers: CallHandlers): Promise<ResultMessage> {
  if (!live) {
    return refused(call, { name: 'AbortError', message: 'The run of this call is over' });
  }

  const parsed = parseContextCall(call.name, call.args);

  if (!parsed.ok) {
    return refused(call, { name: 'HostError', ...parsed.error });
  }

  const { name, args } = parsed.call;
  const handler = handlers[name] as ((args: unknown) => Promise<unknown>) | undefined;

  if (handler === undefined) {
    const message = `ctx.${name} is not available in this version of Wissel yet`;

    return refused(call, { name: 'HostError', code: 'internal', message });
  }

  try {
    return { type: 'result', call: call.call, ok: true, value: await handler(args) };
  } catch (error) {
    if (isHostError(error) && isHostErrorCode(error.code)) {
      const { code, message, issues } = error;

      return refused(call, { name: 'HostError', code, message, ...(issues && { issues }) });
    }

    return refused(call, { name: 'HostError', code: 'internal', message: `ctx.${name} failed in the host` });
  }
}

function refused(call: CallMessage, error: CallError): ResultMessage {
  return { type: 'result', call: call.call, ok: false, error };
}
