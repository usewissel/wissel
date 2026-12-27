import { isHostError, isHostErrorCode } from '@wissel/sdk';
import { parseContextCall } from '@wissel/sdk/schemas';
import type { ContextCallArgs, ContextCallName, ContextCallResult } from '@wissel/sdk/schemas';

import type { CallError, HostMessage, SandboxMessage } from '../../shared/sandbox/messages';

/** A call of the context, as a sandbox sends it. */
export type CallMessage = Extract<SandboxMessage, { type: 'call' }>;

/** The answer to a call of the context, as the main process sends it. */
export type ResultMessage = Extract<HostMessage, { type: 'result' }>;

/** The run a call of the context is made in: its plugin, and its signal, aborted once the run is cancelled or over. */
export interface CallRun {
  plugin: string;
  signal: AbortSignal;
}

/**
 * The calls of the context the host carries out, by name, each given the run of the call. A handler resolves with the
 * call's result, or rejects with a `HostError` of a code the contract knows, which the plugin receives as it is; any
 * other rejection reaches the plugin as `internal`. A handler stops the work of its call, such as a request, once the
 * run's signal is aborted, and whatever it rejects with from then on reaches the plugin as an `AbortError`.
 */
export type CallHandlers = {
  [Name in ContextCallName]?: (args: ContextCallArgs<Name>, run: CallRun) => Promise<ContextCallResult<Name>>;
};

const OVER: CallError = { name: 'AbortError', message: 'The run of this call is over' };

/**
 * Answers `call`, a call of the context from a sandbox, checked before the host does anything with it: a call made
 * with no `run`, since its run is no longer live, is refused as aborted; one that does not parse against the
 * contract's schema as `invalid`; one the host has no handler for in `handlers` as `internal`, not available yet. Only
 * a call that passes all of these reaches its handler, with `run`. Whatever throws on the way, the parse included, is
 * told as a handler's failure is, so every call is answered.
 */
export async function answerCall(
  call: CallMessage,
  run: CallRun | undefined,
  handlers: CallHandlers
): Promise<ResultMessage> {
  if (!run) {
    return refused(call, OVER);
  }

  try {
    const parsed = parseContextCall(call.name, call.args);

    if (!parsed.ok) {
      return refused(call, { name: 'HostError', ...parsed.error });
    }

    const { name, args } = parsed.call;
    const handler = handlers[name] as ((args: unknown, run: CallRun) => Promise<unknown>) | undefined;

    if (handler === undefined) {
      const message = `ctx.${name} is not available in this version of Wissel yet`;

      return refused(call, { name: 'HostError', code: 'internal', message });
    }

    return { type: 'result', call: call.call, ok: true, value: await handler(args, run) };
  } catch (error) {
    if (run.signal.aborted) {
      return refused(call, OVER);
    }

    if (isHostError(error) && isHostErrorCode(error.code)) {
      const { code, message, issues } = error;

      return refused(call, { name: 'HostError', code, message, ...(issues && { issues }) });
    }

    return refused(call, { name: 'HostError', code: 'internal', message: `ctx.${call.name} failed in the host` });
  }
}

function refused(call: CallMessage, error: CallError): ResultMessage {
  return { type: 'result', call: call.call, ok: false, error };
}
