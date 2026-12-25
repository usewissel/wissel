import { parseContextCall } from '@wissel/sdk/schemas';

import { sandboxMessageSchema } from '../../shared/sandbox/messages';
import type { SandboxMessage, Thrown } from '../../shared/sandbox/messages';
import type { Plugins, RunnablePlugin } from '../plugins';

import { answerCall } from './calls';
import type { CallHandlers } from './calls';
import type { OpenSandbox, Sandbox, SandboxEvents } from './sandbox-window';

/** How long a sandbox has, from being opened, to load the plugin's code. */
const START_TIMEOUT = 10_000;

/** How long a plugin has, from being asked to cancel its run, to end it, before its sandbox is closed. */
const CANCEL_TIMEOUT = 5_000;

/** How long a sandbox stays open with no run in it. */
const IDLE_TIMEOUT = 60_000;

/** The shortest time between two announcements of progress alone. */
const PROGRESS_INTERVAL = 100;

const MAX_NAME_LENGTH = 100;

const MAX_MESSAGE_LENGTH = 1000;

/**
 * Where a run stands: running, with the progress the plugin last reported and whether the user asked to cancel it;
 * finished, once `handle` returned; cancelled, once the plugin ended the run after the user cancelled it, or did not end
 * it in time and its sandbox was closed; failed, once the plugin threw or its code could not be loaded; or stopped by
 * the host, because the plugin changed, its sandbox went away, or its code did not load in time.
 */
export type RunStatus =
  | { kind: 'running'; progress: number | null; cancelling: boolean }
  | { kind: 'finished' }
  | { kind: 'cancelled' }
  | { kind: 'failed'; error: Thrown }
  | { kind: 'stopped'; reason: 'changed' | 'gone' | 'timed-out' };

type EndStatus = Exclude<RunStatus, { kind: 'running' }>;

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
  /**
   * Cancels the run of the plugin `id`, if it is running: aborts its signal and gives the plugin some seconds to end
   * the run before its sandbox is closed. A run not yet handed to its sandbox is cancelled at once.
   */
  cancel(id: string): void;
  /** Lets go of the last run of the plugin `id`, unless it is still running. */
  dismiss(id: string): void;
}

export interface RuntimeOptions {
  plugins: Pick<Plugins, 'runnable' | 'onChange'>;
  openSandbox: OpenSandbox;
  /** The calls of the context the host carries out; every other call is refused as not available yet. */
  handlers: CallHandlers;
}

interface RunEntry extends Run {
  /** The id the run has in its sandbox, once the sandbox was asked to run it. */
  id?: number;
  /** Aborts the signal the handlers of the run's calls are given, once the run is cancelled or over. */
  controller: AbortController;
}

/** A plugin's sandbox, from being opened until it is closed or gone. */
interface Slot {
  plugin: string;
  /** The revision of the plugin's files the sandbox runs. */
  revision: number;
  /** Resolves with the sandbox once it is open, or rejects if it could not be opened. */
  opening: Promise<Sandbox>;
  /** The sandbox, once it is open and the slot not let go. */
  sandbox?: Sandbox;
  /** Whether the plugin's code is loaded. */
  ready: boolean;
  /** Whether the slot was let go. */
  released: boolean;
  startTimer: ReturnType<typeof setTimeout>;
  /** Closes the sandbox once it has had no run in it for a while. */
  idleTimer?: ReturnType<typeof setTimeout>;
  /** Closes the sandbox if the plugin does not end the run the user cancelled in time. */
  cancelTimer?: ReturnType<typeof setTimeout>;
}

/**
 * Runs the plugins of `plugins` in sandboxes that `openSandbox` opens. A plugin runs only while it may, as `plugins`
 * tells: whenever the plugins change, the sandbox of a plugin that may no longer run, or now runs another revision of
 * its files, is closed, and the run in it stopped. A sandbox stays open between runs, and the next run of its plugin
 * opens no new one, until it has had no run in it for a minute and is closed. Every message from a sandbox is parsed
 * before the runtime acts on it, and one that does not parse is dropped; so is one from a sandbox the runtime has let
 * go, or about a run that is not the plugin's current one. The calls of a run are carried out by `handlers` with the
 * run's signal, which is aborted once the run is cancelled or over, its sandbox closed included.
 */
export function createRuntime({ plugins, openSandbox, handlers }: RuntimeOptions): Runtime {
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

  /** Whether `id` is the run going on now in the plugin `plugin`, cancelled or not. */
  function isCurrent(plugin: string, id: number): boolean {
    const run = runs.get(plugin);

    return run?.status.kind === 'running' && run.id === id;
  }

  /** Whether `id` is the run going on now in the plugin `plugin`, and the user has not cancelled it. */
  function isLive(plugin: string, id: number): boolean {
    const run = runs.get(plugin);

    return run?.status.kind === 'running' && !run.status.cancelling && run.id === id;
  }

  /**
   * Ends the run of the plugin `plugin` with `status`, if it is running, and aborts its signal; from then on, the
   * plugin's sandbox, if it stays open, waits for its next run until it has been idle for too long.
   */
  function end(plugin: string, status: EndStatus): void {
    const run = runs.get(plugin);

    if (run?.status.kind !== 'running') {
      return;
    }

    runs.set(plugin, { ...run, status });
    run.controller.abort();
    notify();

    const slot = slots.get(plugin);

    if (slot) {
      clearTimeout(slot.cancelTimer);
      idle(slot);
    }
  }

  /** Has `slot` closed once it has stayed with no run in it for too long. */
  function idle(slot: Slot): void {
    clearTimeout(slot.idleTimer);
    slot.idleTimer = setTimeout(() => release(slot), IDLE_TIMEOUT);
  }

  /** Opens a sandbox for the plugin `plugin`, once its last sandbox is closed. */
  function open(plugin: string, { revision, main }: RunnablePlugin): void {
    const events: SandboxEvents = {
      message: (message) => receive(slot, message),
      gone: () => release(slot, { kind: 'stopped', reason: 'gone' }),
    };
    const opening = (async () => {
      await closing.get(plugin);

      return openSandbox({ id: plugin, entry: main }, events);
    })();
    const slot: Slot = {
      plugin,
      revision,
      opening,
      ready: false,
      released: false,
      startTimer: setTimeout(() => release(slot, { kind: 'stopped', reason: 'timed-out' }), START_TIMEOUT),
    };

    slots.set(plugin, slot);
    void opening.then(
      (sandbox) => {
        if (!slot.released) {
          slot.sandbox = sandbox;
          dispatch(slot);
        }
      },
      () => release(slot, { kind: 'stopped', reason: 'gone' })
    );
  }

  /** Lets go of `slot`, closing its sandbox, and ends the run in it, if there is one, with `status`. */
  function release(slot: Slot, status?: EndStatus): void {
    if (slots.get(slot.plugin) !== slot) {
      return;
    }

    slots.delete(slot.plugin);
    clearTimeout(slot.startTimer);
    clearTimeout(slot.idleTimer);
    clearTimeout(slot.cancelTimer);
    slot.released = true;

    if (status) {
      end(slot.plugin, status);
    }

    close(slot);
  }

  /**
   * Closes the sandbox of `slot`, the moment it opens if it is still opening; the plugin's next sandbox opens only once
   * this one is closed. A sandbox that could not be opened leaves nothing to close.
   */
  function close(slot: Slot): void {
    const { plugin } = slot;
    const closed = slot.sandbox
      ? slot.sandbox.close()
      : slot.opening.then(
          (sandbox) => sandbox.close(),
          () => undefined
        );
    const forget = () => {
      if (closing.get(plugin) === closed) {
        closing.delete(plugin);
      }
    };

    closing.set(plugin, closed);
    void closed.then(forget, forget);
  }

  /**
   * Asks the sandbox of `slot` to run the plugin's run waiting for it, once the sandbox is open and ready, and tells
   * whether it did.
   */
  function dispatch(slot: Slot): boolean {
    const run = runs.get(slot.plugin);

    if (!slot.sandbox || !slot.ready || run?.status.kind !== 'running' || run.id !== undefined) {
      return false;
    }

    const id = nextRun;

    nextRun += 1;
    clearTimeout(slot.idleTimer);
    runs.set(slot.plugin, { ...run, id });
    slot.sandbox.post({ type: 'run', run: id, url: run.url });

    return true;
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
      clearTimeout(slot.startTimer);
      slot.ready = true;

      if (!dispatch(slot)) {
        idle(slot);
      }
    } else if (message.type === 'load-failed') {
      if (!slot.ready) {
        release(slot, { kind: 'failed', error: clipped(message.error) });
      }
    } else if (message.type === 'call') {
      const run = runs.get(plugin);
      const callRun = run && isLive(plugin, message.run) ? { plugin, signal: run.controller.signal } : undefined;

      void answerCall(message, callRun, handlers).then((result) => {
        if (slots.get(plugin) === slot) {
          slot.sandbox?.post(result);
        }
      });
    } else if (isCurrent(plugin, message.run)) {
      if (message.type === 'progress') {
        reportProgress(plugin, message.progress);
      } else if (!isLive(plugin, message.run)) {
        end(plugin, { kind: 'cancelled' });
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

    if (parsed.ok && run?.status.kind === 'running') {
      runs.set(plugin, { ...run, status: { ...run.status, progress: parsed.call.args.fraction } });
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
      runs.set(id, {
        plugin: id,
        url,
        status: { kind: 'running', progress: null, cancelling: false },
        controller: new AbortController(),
      });
      notify();

      const slot = slots.get(id);

      if (slot) {
        dispatch(slot);
      } else {
        open(id, runnable);
      }
    },
    cancel(id) {
      const run = runs.get(id);
      const slot = slots.get(id);

      if (run?.status.kind !== 'running' || run.status.cancelling) {
        return;
      }

      if (run.id === undefined || !slot?.sandbox) {
        end(id, { kind: 'cancelled' });

        return;
      }

      runs.set(id, { ...run, status: { ...run.status, cancelling: true } });
      run.controller.abort();
      notify();
      slot.sandbox.post({ type: 'cancel', run: run.id });
      slot.cancelTimer = setTimeout(() => release(slot, { kind: 'cancelled' }), CANCEL_TIMEOUT);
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
