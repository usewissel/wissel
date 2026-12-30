import { createHostError } from '@wissel/sdk';
import type { Plugin } from '@wissel/sdk';

import type { CallError, HostMessage, SandboxMessage, Thrown } from '../shared/sandbox/messages';

import { createContext } from './context';
import type { HostCall } from './context';

/** Imports the module at `url`, an address on the plugin's origin. */
export type ImportModule = (url: string) => Promise<unknown>;

interface PendingCall {
  /** The run the call was made in. */
  run: number;
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/**
 * Runs the plugin whose code is at `entry` among its files over `port`, the sandbox's port to the main process. It
 * imports the code with `importModule` and tells the main process whether it is ready; from then on it runs the
 * plugin's `handle` for every run the main process asks for, with a context whose calls travel over the port and whose
 * texts come with the run, and tells how each run ended: returned, with the summary `handle` resolved with unless it
 * gave none or an empty text, or threw, as a `TypeError` once `handle` resolved with anything but a text or nothing.
 * Once a run is over, its signal is aborted, so that work the plugin left running stops. A run the main process
 * cancels has its signal aborted, and its calls still waiting for an answer rejected, at once. What kept the code from
 * loading, and what `handle` threw, also go to the sandbox's console, which its DevTools show.
 */
export async function startSandbox(port: MessagePort, entry: string, importModule: ImportModule): Promise<void> {
  const pending = new Map<number, PendingCall>();
  const controllers = new Map<number, AbortController>();
  let nextCall = 0;
  let plugin: Plugin;

  function post(message: SandboxMessage): void {
    port.postMessage(message);
  }

  try {
    plugin = await loadPlugin(entry, importModule);
  } catch (error) {
    post({ type: 'load-failed', error: thrown(error) });
    console.error("The plugin's code could not be loaded:", error);

    return;
  }

  function call(run: number, name: string, args: unknown): Promise<unknown> {
    const id = nextCall;

    nextCall += 1;

    return new Promise((resolve, reject) => {
      try {
        post({ type: 'call', run, call: id, name, args });
      } catch (error) {
        const message = `ctx.${name} was refused: its arguments cannot be sent to the host: ${thrown(error).message}`;

        reject(createHostError({ code: 'invalid', message }));

        return;
      }

      pending.set(id, { run, resolve, reject });
    });
  }

  function report(run: number, progress: unknown): void {
    try {
      post({ type: 'progress', run, progress });
    } catch {
      // Progress that cannot be sent is dropped, as the host drops progress that does not parse.
    }
  }

  async function handle({ run, url, locale, texts }: Extract<HostMessage, { type: 'run' }>): Promise<void> {
    const controller = new AbortController();
    const hostCall = ((name, args) => call(run, name, args)) as HostCall;

    controllers.set(run, controller);

    try {
      const summary: unknown = await plugin.handle(
        url,
        createContext(hostCall, (progress) => report(run, progress), controller.signal, { locale, texts })
      );

      if (summary !== undefined && typeof summary !== 'string') {
        throw new TypeError(`handle resolved with ${describe(summary)}, where a summary is a text or nothing`);
      }

      post({ type: 'returned', run, ...(summary !== undefined && summary !== '' && { summary }) });
    } catch (error) {
      post({ type: 'threw', run, error: thrown(error) });
      console.error('handle threw:', error);
    } finally {
      controllers.delete(run);
      controller.abort();
    }
  }

  function cancel(run: number): void {
    const cancelled = () => new DOMException('The run was cancelled', 'AbortError');

    controllers.get(run)?.abort(cancelled());

    for (const [id, waiting] of pending) {
      if (waiting.run === run) {
        pending.delete(id);
        waiting.reject(cancelled());
      }
    }
  }

  function settle(result: Extract<HostMessage, { type: 'result' }>): void {
    const waiting = pending.get(result.call);

    if (!waiting) {
      return;
    }

    pending.delete(result.call);

    if (result.ok) {
      waiting.resolve(result.value);
    } else {
      waiting.reject(rebuilt(result.error));
    }
  }

  port.onmessage = ({ data }: MessageEvent<HostMessage>) => {
    if (data.type === 'run') {
      void handle(data);
    } else if (data.type === 'cancel') {
      cancel(data.run);
    } else {
      settle(data);
    }
  };

  post({ type: 'ready' });
}

/** Imports the plugin's code at `entry` among its files, and takes the plugin from its default export. */
async function loadPlugin(entry: string, importModule: ImportModule): Promise<Plugin> {
  const module = await importModule(`/${entry.split('/').map(encodeURIComponent).join('/')}`);
  const plugin = (module as { default?: unknown }).default;

  if (typeof plugin !== 'object' || plugin === null || typeof (plugin as Partial<Plugin>).handle !== 'function') {
    throw new TypeError("The plugin's code exports no handle in its default export");
  }

  return plugin as Plugin;
}

/** What kind of value `value` is, in words. */
function describe(value: unknown): string {
  if (value === null) {
    return 'null';
  }

  return Array.isArray(value) ? 'an array' : `a value of the type ${typeof value}`;
}

/** The error a call rejects with, rebuilt from the host's refusal. */
function rebuilt(error: CallError): Error {
  return error.name === 'AbortError' ? new DOMException(error.message, 'AbortError') : createHostError(error);
}

/** What the plugin threw, as the main process is told it. */
function thrown(error: unknown): Thrown {
  try {
    return error instanceof Error
      ? { name: String(error.name), message: String(error.message) }
      : { name: 'Error', message: String(error) };
  } catch {
    return { name: 'Error', message: 'The plugin threw a value that cannot be read as text' };
  }
}
