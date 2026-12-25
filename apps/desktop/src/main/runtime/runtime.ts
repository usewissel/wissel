import { parseContextCall } from '@wissel/sdk/schemas';

import { sandboxMessageSchema } from '../../shared/sandbox/messages';
import type { SandboxMessage, Thrown } from '../../shared/sandbox/messages';
import type { Plugins, RunnablePlugin } from '../plugins';

import { answerCall } from './calls';
import type { CallHandlers } from './calls';
import type { OpenSandbox, Sandbox } from './sandbox-window';

/** How long a sandbox has, from being opened, to load the plugin's code. */
const START_TIMEOUT = 10_000;

/** The shortest time between two announcements of progress alone. */
const PROGRESS_INTERVAL = 100;

const MAX_NAME_LENGTH = 100;

const MAX_MESSAGE_LENGTH = 1000;

/** The calls of the context the host carries out; every other call is refused as not available yet. */
const handlers: CallHandlers = {};

/**
 * Where a run stands: running, with the progress the plugin last reported; finished, once `handle` returned; failed,
 * once the plugin threw or its code could not be loaded; or stopped by the host, because the plugin changed, its
 * sandbox went away, or its code did not load in time.
 */
export type RunStatus =
  | { kind: 'running'; progress: number | null }
  | { kind: 'finished' }
  | { kind: 'failed'; error: Thrown }
  | { kind: 'stopped'; reason: 'changed' | 'gone' | 'timed-out' };

/** A link handed to a plugin, and where its handling stands. */
export interface Run {
  plugin: string;
  url: string;
  status: RunStatus;
}

/** Runs plugins in their sandboxes when the user hands them a link. */
export interface Runtime {
  /** The last run of each plugin that has one, in the order they started. */
  runs(): Run[];
  /** Calls `listener` after every change to the runs, until the returned function is called. */
  onChange(listener: () => void): () => void;
  /**
   * Hands `url` to the plugin `id`, opening its sandbox if it has none, in place of the plugin's last run. Throws if
   * the plugin may not run, or is running already.
   */
  start(id: string, url: string): void;
  /** Lets go of the last run of the plugin `id`, unless it is still running. */
  dismiss(id: string): void;
}

export interface RuntimeOptions {
  plugins: Pick<Plugins, 'runnable' | 'onChange'>;
  openSandbox: OpenSandbox;
}

interface RunEntry extends Run {
  /** The id the run has in its sandbox, once the sandbox was asked to run it. */
  id?: number;
}

/** A plugin's sandbox, from being opened until it is closed or gone. */
interface Slot {
  plugin: string;
  /** The revision of the plugin's files the sandbox runs. */
  revision: number;
  /** The sandbox, once it is open. */
  sandbox?: Sandbox;
  /** Whether the plugin's code is loaded. */
  ready: boolean;
  /** Whether the slot was let go before the sandbox opened, which closes the sandbox once it does. */
  released: boolean;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Runs the plugins of `plugins` in sandboxes that `openSandbox` opens. A plugin runs only while it may, as `plugins`
 * tells: whenever the plugins change, the sandbox of a plugin that may no longer run, or now runs another revision of
 * its files, is closed, and the run in it stopped. A sandbox stays open between runs, and the next run of its plugin
 * opens no new one. Every message from a sandbox is parsed before the runtime acts on it, and one that does not parse
 * is dropped; so is one from a sandbox the runtime has let go, or about a run that is not the plugin's current one.
 */
export function createRuntime({ plugins, openSandbox }: RuntimeOptions): Runtime {
  const runs = new Map<string, RunEntry>();
  const slots = new Map<string, Slot>();
  const closing = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  let nextRun = 1;
  let progressTimer: ReturnType<typeof setTimeout> | undefined;

  plugins.onChange(() => {
    for (const slot of slots.values()) {
      if (plugins.runnable(slot.plugin)?.revision !== slot.revision) {
        release(slot, { kind: 'stopped', reason: 'changed' });
      }
    }
  });

  function notify(): void {
    clearTimeout(progressTimer);
    progressTimer = undefined;

    for (const listener of listeners) {
      listener();
    }
  }

  function notifySoon(): void {
    progressTimer ??= setTimeout(notify, PROGRESS_INTERVAL);
  }

  /** Whether `id` is the run going on now in the plugin `plugin`. */
  function isCurrent(plugin: string, id: number): boolean {
    const run = runs.get(plugin);

    return run?.status.kind === 'running' && run.id === id;
  }

  /** Ends the run of the plugin `plugin` with `status`, if it is running. */
  function end(plugin: string, status: Exclude<RunStatus, { kind: 'running' }>): void {
    const run = runs.get(plugin);

    if (run?.status.kind === 'running') {
      runs.set(plugin, { ...run, status });
      notify();
    }
  }

  function open(plugin: string, { revision, main }: RunnablePlugin): void {
    const slot: Slot = {
      plugin,
      revision,
      ready: false,
      released: false,
      timer: setTimeout(() => release(slot, { kind: 'stopped', reason: 'timed-out' }), START_TIMEOUT),
    };

    slots.set(plugin, slot);
    void (async () => {
      try {
        await closing.get(plugin);

        const sandbox = await openSandbox(
          { id: plugin, entry: main },
          {
            message: (message) => receive(slot, message),
            gone: () => release(slot, { kind: 'stopped', reason: 'gone' }),
          }
        );

        if (slot.released) {
          close(plugin, sandbox);

          return;
        }

        slot.sandbox = sandbox;
        dispatch(slot);
      } catch {
        release(slot, { kind: 'stopped', reason: 'gone' });
      }
    })();
  }

  /** Lets go of `slot`, closing its sandbox, and ends the run in it with `status`. */
  function release(slot: Slot, status: Exclude<RunStatus, { kind: 'running' }>): void {
    if (slots.get(slot.plugin) !== slot) {
      return;
    }

    slots.delete(slot.plugin);
    clearTimeout(slot.timer);
    slot.released = true;
    end(slot.plugin, status);

    if (slot.sandbox) {
      close(slot.plugin, slot.sandbox);
    }
  }

  /** Closes `sandbox`; the plugin's next sandbox opens once it is closed. */
  function close(plugin: string, sandbox: Sandbox): void {
    const closed = sandbox.close();
    const forget = () => {
      if (closing.get(plugin) === closed) {
        closing.delete(plugin);
      }
    };

    closing.set(plugin, closed);
    void closed.then(forget, forget);
  }

  /** Asks the sandbox of `slot` to run the plugin's run waiting for it, once the sandbox is open and ready. */
  function dispatch(slot: Slot): void {
    const run = runs.get(slot.plugin);

    if (!slot.sandbox || !slot.ready || run?.status.kind !== 'running' || run.id !== undefined) {
      return;
    }

    const id = nextRun;

    nextRun += 1;
    runs.set(slot.plugin, { ...run, id });
    slot.sandbox.post({ type: 'run', run: id, url: run.url });
  }

  function receive(slot: Slot, raw: unknown): void {
    const parsed = sandboxMessageSchema.safeParse(raw);

    if (slots.get(slot.plugin) !== slot || !parsed.success) {
      return;
    }

    handleMessage(slot, parsed.data);
  }

  function handleMessage(slot: Slot, message: SandboxMessage): void {
    const { plugin } = slot;

    if (message.type === 'ready') {
      clearTimeout(slot.timer);
      slot.ready = true;
      dispatch(slot);
    } else if (message.type === 'load-failed') {
      if (!slot.ready) {
        release(slot, { kind: 'failed', error: clipped(message.error) });
      }
    } else if (message.type === 'call') {
      void answerCall(message, isCurrent(plugin, message.run), handlers).then((result) => {
        if (slots.get(plugin) === slot) {
          slot.sandbox?.post(result);
        }
      });
    } else if (isCurrent(plugin, message.run)) {
      if (message.type === 'progress') {
        reportProgress(plugin, message.progress);
      } else if (message.type === 'returned') {
        end(plugin, { kind: 'finished' });
      } else {
        end(plugin, { kind: 'failed', error: clipped(message.error) });
      }
    }
  }

  function reportProgress(plugin: string, progress: unknown): void {
    const parsed = parseContextCall('progress', progress);
    const run = runs.get(plugin);

    if (parsed.ok && run) {
      runs.set(plugin, { ...run, status: { kind: 'running', progress: parsed.call.args.fraction } });
      notifySoon();
    }
  }

  return {
    runs: () => [...runs.values()].map(({ plugin, url, status }) => ({ plugin, url, status })),
    onChange(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    start(id, url) {
      const runnable = plugins.runnable(id);

      if (!runnable) {
        throw new Error(`The plugin ${id} may not run`);
      }

      if (runs.get(id)?.status.kind === 'running') {
        throw new Error(`The plugin ${id} is running already`);
      }

      runs.delete(id);
      runs.set(id, { plugin: id, url, status: { kind: 'running', progress: null } });
      notify();

      const slot = slots.get(id);

      if (slot) {
        dispatch(slot);
      } else {
        open(id, runnable);
      }
    },
    dismiss(id) {
      if (runs.get(id)?.status.kind !== 'running' && runs.delete(id)) {
        notify();
      }
    },
  };
}

/** What a plugin threw, cut down to a length the interface can show. */
function clipped({ name, message }: Thrown): Thrown {
  return { name: clip(name, MAX_NAME_LENGTH), message: clip(message, MAX_MESSAGE_LENGTH) };
}

function clip(text: string, length: number): string {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}
