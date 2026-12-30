import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HostMessage } from '../../shared/sandbox/messages';
import type { PluginFiles, RunnablePlugin } from '../plugins';

import type { CallHandlers, CallRun } from './calls';
import { createRuntime } from './runtime';
import type { DevToolsOptions, OpenSandbox, SandboxEvents } from './sandbox-window';

const ID = 'example.archive';
const URL = 'https://archive.org/details/film';

/** The texts of every runnable plugin the test sets, as a run of it gets them. */
const TEXTS = { locale: 'ru', texts: { name: 'Архив', 'picker.title': 'Сохранить {title}' } };

/** A sandbox the runtime opened, played by the test. */
interface FakeSandbox {
  plugin: { id: string; entry: string };
  events: SandboxEvents;
  /** How the sandbox was asked to open its DevTools as it opened, if it was. */
  devTools: DevToolsOptions | undefined;
  /** How many times the sandbox was asked to show its DevTools once open. */
  devToolsShown: number;
  posted: HostMessage[];
  closed: boolean;
}

/**
 * A runtime over installed plugins the test sets, in sandboxes the test plays. `closeWith` gives what closing a
 * sandbox resolves with; `failOpen` has opening a sandbox fail; `handlers` carry out the calls of the context.
 */
function setUp(options: { closeWith?: () => Promise<void>; failOpen?: boolean; handlers?: CallHandlers } = {}) {
  const runnable = new Map<string, RunnablePlugin>();
  const listeners = new Set<() => void>();
  const opened: FakeSandbox[] = [];
  const openSandbox: OpenSandbox = (plugin, events, devTools) => {
    if (options.failOpen) {
      return Promise.reject(new Error('The window could not load'));
    }

    const sandbox: FakeSandbox = { plugin, events, devTools, devToolsShown: 0, posted: [], closed: false };

    opened.push(sandbox);

    return Promise.resolve({
      post: (message) => sandbox.posted.push(message),
      openDevTools() {
        sandbox.devToolsShown += 1;
      },
      close() {
        sandbox.closed = true;

        return options.closeWith?.() ?? Promise.resolve();
      },
    });
  };
  const runtime = createRuntime({
    plugins: {
      runnable: (id) => runnable.get(id),
      texts: (id) => (runnable.has(id) ? TEXTS : undefined),
      onChange(listener) {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
    },
    openSandbox,
    handlers: options.handlers ?? {},
  });
  const changes = vi.fn();

  runtime.onChange(changes);

  return {
    runtime,
    opened,
    changes,
    /** Sets the plugin `id` as runnable at `revision` from `source`, or as not runnable, and tells the runtime. */
    set(id: string, revision: number | undefined, source: RunnablePlugin['source'] = 'folder') {
      if (revision === undefined) {
        runnable.delete(id);
      } else {
        runnable.set(id, { id, revision, source, main: 'plugin.js', files: {} as PluginFiles, sites: [], signIn: [] });
      }

      for (const listener of listeners) {
        listener();
      }
    },
  };
}

/** Lets the runtime open a sandbox and take its answers. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

/** A runtime whose plugin `ID` runs the link `URL` in its sandbox, ready, as its run 1. */
async function running(options?: Parameters<typeof setUp>[0]) {
  const test = setUp(options);

  test.set(ID, 1);
  test.runtime.start(ID, URL);
  await settle();

  const sandbox = test.opened[0];

  sandbox.events.message({ type: 'ready' });

  return { ...test, sandbox };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createRuntime', () => {
  it('refuses to start a plugin that may not run, or one running already', () => {
    const { runtime, set } = setUp();

    expect(() => runtime.start(ID, URL)).toThrow(`The plugin ${ID} may not run`);

    set(ID, 1);
    runtime.start(ID, URL);

    expect(() => runtime.start(ID, URL)).toThrow(`The plugin ${ID} is running already`);
  });

  it("opens the plugin's sandbox, runs handle with the link and the plugin's texts once the code is loaded, and tells it finished", async () => {
    const { runtime, opened, changes, set } = setUp();

    set(ID, 1);
    runtime.start(ID, URL);

    expect(runtime.runs()).toEqual([
      { plugin: ID, url: URL, status: { kind: 'running', progress: null, cancelling: false } },
    ]);
    expect(changes).toHaveBeenCalledTimes(1);

    await settle();

    const [sandbox] = opened;

    expect(sandbox.plugin).toEqual({ id: ID, entry: 'plugin.js' });
    expect(sandbox.posted).toEqual([]);

    sandbox.events.message({ type: 'ready' });

    expect(sandbox.posted).toEqual([{ type: 'run', run: 1, url: URL, ...TEXTS }]);

    sandbox.events.message({ type: 'returned', run: 1 });

    expect(runtime.runs()).toEqual([{ plugin: ID, url: URL, status: { kind: 'finished' } }]);
    expect(changes).toHaveBeenCalledTimes(2);
  });

  it("keeps the sandbox for the plugin's next run, which takes the place of its last", async () => {
    const { runtime, opened, sandbox } = await running();

    sandbox.events.message({ type: 'returned', run: 1 });
    runtime.start(ID, `${URL}/2`);

    expect(opened).toHaveLength(1);
    expect(sandbox.posted.at(-1)).toEqual({ type: 'run', run: 2, url: `${URL}/2`, ...TEXTS });
    expect(runtime.runs()).toEqual([
      { plugin: ID, url: `${URL}/2`, status: { kind: 'running', progress: null, cancelling: false } },
    ]);
  });

  it('tells what the plugin threw, cut down to a length the interface can show', async () => {
    const { runtime, sandbox } = await running();

    sandbox.events.message({ type: 'threw', run: 1, error: { name: 'RangeError', message: 'x'.repeat(5000) } });

    const [{ status }] = runtime.runs();

    expect(status).toEqual({ kind: 'failed', error: { name: 'RangeError', message: `${'x'.repeat(999)}…` } });
  });

  it('tells the summary the plugin gave as its run finished, cut down to a length the interface can show', async () => {
    const { runtime, sandbox } = await running();

    sandbox.events.message({ type: 'returned', run: 1, summary: `Queued 3 tracks\n${'x'.repeat(5000)}` });

    expect(runtime.runs()[0].status).toEqual({
      kind: 'finished',
      summary: `Queued 3 tracks\n${'x'.repeat(1000 - 17)}…`,
    });
  });

  it.each([
    [`${'x'.repeat(998)}😀 and more`, `${'x'.repeat(998)}…`],
    [`${'x'.repeat(997)}😀 and more`, `${'x'.repeat(997)}😀…`],
  ])('never cuts a surrogate pair in two, as of %#', async (message, clipped) => {
    const { runtime, sandbox } = await running();

    sandbox.events.message({ type: 'threw', run: 1, error: { name: 'Error', message } });

    expect(runtime.runs()[0].status).toEqual({ kind: 'failed', error: { name: 'Error', message: clipped } });
  });

  it("fails a run whose plugin's code could not be loaded, and closes its sandbox", async () => {
    const { runtime, opened, set } = setUp();

    set(ID, 1);
    runtime.start(ID, URL);
    await settle();
    opened[0].events.message({ type: 'load-failed', error: { name: 'SyntaxError', message: 'Unexpected token' } });

    expect(runtime.runs()[0].status).toEqual({
      kind: 'failed',
      error: { name: 'SyntaxError', message: 'Unexpected token' },
    });
    expect(opened[0].closed).toBe(true);

    runtime.start(ID, URL);
    await settle();

    expect(opened).toHaveLength(2);
  });

  it('stops a run whose code does not load in time, and closes its sandbox', async () => {
    const { runtime, opened, set } = setUp();

    set(ID, 1);
    runtime.start(ID, URL);
    await vi.advanceTimersByTimeAsync(9_999);

    expect(runtime.runs()[0].status.kind).toBe('running');

    await vi.advanceTimersByTimeAsync(1);

    expect(runtime.runs()[0].status).toEqual({ kind: 'stopped', reason: 'timed-out' });
    expect(opened[0].closed).toBe(true);
  });

  it.each([
    ['is read again', 2],
    ['may no longer run', undefined],
  ])('stops the run and closes the sandbox of a plugin that %s', async (_case, revision) => {
    const { runtime, sandbox, set } = await running();

    set(ID, revision);

    expect(runtime.runs()[0].status).toEqual({ kind: 'stopped', reason: 'changed' });
    expect(sandbox.closed).toBe(true);
  });

  it("closes a sandbox opened after its plugin changed, and opens the plugin's next one once it is closed", async () => {
    let closed: () => void = () => undefined;
    const { runtime, opened, set } = setUp({ closeWith: () => new Promise((resolve) => (closed = resolve)) });

    set(ID, 1);
    runtime.start(ID, URL);
    set(ID, 2);
    await settle();

    expect(opened[0].closed).toBe(true);

    runtime.start(ID, URL);
    await settle();

    expect(opened).toHaveLength(1);

    closed();
    await settle();

    expect(opened).toHaveLength(2);
  });

  it('opens no second sandbox for a plugin while the one let go of before it opened is still to be closed', async () => {
    let closed: () => void = () => undefined;
    const { runtime, opened, set } = setUp({ closeWith: () => new Promise((resolve) => (closed = resolve)) });

    set(ID, 1);
    runtime.start(ID, URL);
    set(ID, 2);
    runtime.start(ID, URL);
    await settle();

    expect(opened).toHaveLength(1);
    expect(opened[0].closed).toBe(true);

    closed();
    await settle();

    expect(opened).toHaveLength(2);
    expect(opened[1].closed).toBe(false);
  });

  it('stops the run of a sandbox that goes away, and opens a new one for the next run', async () => {
    const { runtime, opened, sandbox } = await running();

    sandbox.events.gone();

    expect(runtime.runs()[0].status).toEqual({ kind: 'stopped', reason: 'gone' });

    runtime.start(ID, URL);
    await settle();

    expect(opened).toHaveLength(2);
  });

  it('stops a run whose sandbox could not be opened', async () => {
    const { runtime, set } = setUp({ failOpen: true });

    set(ID, 1);
    runtime.start(ID, URL);
    await settle();

    expect(runtime.runs()[0].status).toEqual({ kind: 'stopped', reason: 'gone' });
  });

  it('answers the calls of the current run, and refuses those of a run that is over as aborted', async () => {
    const { sandbox } = await running();

    sandbox.events.message({ type: 'call', run: 1, call: 0, name: 'storage.keys', args: undefined });
    await settle();
    sandbox.events.message({ type: 'returned', run: 1 });
    sandbox.events.message({ type: 'call', run: 1, call: 1, name: 'storage.keys', args: undefined });
    await settle();

    expect(sandbox.posted.slice(1)).toEqual([
      {
        type: 'result',
        call: 0,
        ok: false,
        error: {
          name: 'HostError',
          code: 'internal',
          message: 'ctx.storage.keys is not available in this version of Wissel yet',
        },
      },
      { type: 'result', call: 1, ok: false, error: { name: 'AbortError', message: 'The run of this call is over' } },
    ]);
  });

  describe('the signal of a run', () => {
    /** Handlers whose `storage.keys` keeps the run it was given and settles only once its signal is aborted. */
    function hanging() {
      const runs: CallRun[] = [];
      const handlers: CallHandlers = {
        'storage.keys': (_args, run) => {
          runs.push(run);

          return new Promise((_, reject) => {
            run.signal.addEventListener('abort', () => reject(new Error('The request was aborted')));
          });
        },
      };

      return { runs, handlers };
    }

    function callKeys(sandbox: FakeSandbox, run = 1, call = 0): void {
      sandbox.events.message({ type: 'call', run, call, name: 'storage.keys', args: undefined });
    }

    it("hands a call's handler the plugin and the signal of its run", async () => {
      const { runs, handlers } = hanging();
      const { sandbox } = await running({ handlers });

      callKeys(sandbox);
      await settle();

      expect(runs).toHaveLength(1);
      expect(runs[0].plugin).toBe(ID);
      expect(runs[0].signal.aborted).toBe(false);
    });

    it('aborts it once the run is over, and answers the call it stopped as aborted', async () => {
      const { runs, handlers } = hanging();
      const { sandbox } = await running({ handlers });

      callKeys(sandbox);
      await settle();
      sandbox.events.message({ type: 'returned', run: 1 });
      await settle();

      expect(runs[0].signal.aborted).toBe(true);
      expect(sandbox.posted.at(-1)).toEqual({
        type: 'result',
        call: 0,
        ok: false,
        error: { name: 'AbortError', message: 'The run of this call is over' },
      });
    });

    it('aborts it as soon as the user cancels the run, before the plugin ends it', async () => {
      const { runs, handlers } = hanging();
      const { runtime, sandbox } = await running({ handlers });

      callKeys(sandbox);
      await settle();
      runtime.cancel(ID);

      expect(runtime.runs()[0].status).toMatchObject({ kind: 'running', cancelling: true });
      expect(runs[0].signal.aborted).toBe(true);
    });

    it('aborts it when the plugin changes and its sandbox is closed', async () => {
      const { runs, handlers } = hanging();
      const { sandbox, set } = await running({ handlers });

      callKeys(sandbox);
      await settle();
      set(ID, 2);

      expect(runs[0].signal.aborted).toBe(true);
    });

    it("gives the plugin's next run a signal of its own", async () => {
      const { runs, handlers } = hanging();
      const { runtime, sandbox } = await running({ handlers });

      sandbox.events.message({ type: 'returned', run: 1 });
      runtime.start(ID, URL);
      callKeys(sandbox, 2);
      await settle();

      expect(runs).toHaveLength(1);
      expect(runs[0].signal.aborted).toBe(false);
    });
  });

  it('drops a message that does not parse, or that is about another run than the current one', async () => {
    const { runtime, sandbox } = await running();

    sandbox.events.message({ type: 'returned', run: '1' });
    sandbox.events.message({ type: 'returned', run: 2 });
    sandbox.events.message({ type: 'threw', run: 2, error: { name: 'Error', message: 'Not this run' } });
    sandbox.events.message({ type: 'run', run: 1, url: URL });

    expect(runtime.runs()[0].status.kind).toBe('running');
  });

  it('drops what a sandbox it let go of sends', async () => {
    const { runtime, sandbox, set } = await running();

    set(ID, 2);
    sandbox.events.message({ type: 'returned', run: 1 });

    expect(runtime.runs()[0].status).toEqual({ kind: 'stopped', reason: 'changed' });
  });

  it('keeps the progress the plugin reports, drops progress that does not parse, and tells of it at most every 100 ms', async () => {
    const { runtime, sandbox, changes } = await running();
    const before = changes.mock.calls.length;

    sandbox.events.message({ type: 'progress', run: 1, progress: { fraction: 0.25 } });
    sandbox.events.message({ type: 'progress', run: 1, progress: { fraction: 0.5 } });
    sandbox.events.message({ type: 'progress', run: 1, progress: { fraction: 2 } });

    expect(runtime.runs()[0].status).toEqual({ kind: 'running', progress: 0.5, cancelling: false });
    expect(changes).toHaveBeenCalledTimes(before);

    await vi.advanceTimersByTimeAsync(100);

    expect(changes).toHaveBeenCalledTimes(before + 1);
  });

  it('lets go of a run that is over, and not of one that is running', async () => {
    const { runtime, sandbox } = await running();

    runtime.dismiss(ID);

    expect(runtime.runs()).toHaveLength(1);

    sandbox.events.message({ type: 'returned', run: 1 });
    runtime.dismiss(ID);

    expect(runtime.runs()).toEqual([]);
  });

  describe('cancelling', () => {
    it('asks the sandbox to cancel the run, and tells that it is cancelling', async () => {
      const { runtime, sandbox } = await running();

      runtime.cancel(ID);
      runtime.cancel(ID);

      expect(sandbox.posted.slice(1)).toEqual([{ type: 'cancel', run: 1 }]);
      expect(runtime.runs()[0].status).toEqual({ kind: 'running', progress: null, cancelling: true });
    });

    it.each([
      ['returns', { type: 'returned', run: 1 }],
      ['returns with a summary', { type: 'returned', run: 1, summary: 'Queued 3 tracks' }],
      ['throws', { type: 'threw', run: 1, error: { name: 'AbortError', message: 'The run was cancelled' } }],
    ])('cancels the run once the plugin %s, and keeps its sandbox', async (_case, ending) => {
      const { runtime, sandbox } = await running();

      runtime.cancel(ID);
      sandbox.events.message({ type: 'progress', run: 1, progress: { fraction: 0.5 } });

      expect(runtime.runs()[0].status).toEqual({ kind: 'running', progress: 0.5, cancelling: true });

      sandbox.events.message(ending);
      await vi.advanceTimersByTimeAsync(5_000);

      expect(runtime.runs()[0].status).toEqual({ kind: 'cancelled' });
      expect(sandbox.closed).toBe(false);
    });

    it('closes the sandbox of a plugin that does not end the run in time', async () => {
      const { runtime, opened, sandbox } = await running();

      runtime.cancel(ID);
      await vi.advanceTimersByTimeAsync(4_999);

      expect(sandbox.closed).toBe(false);

      await vi.advanceTimersByTimeAsync(1);

      expect(runtime.runs()[0].status).toEqual({ kind: 'cancelled' });
      expect(sandbox.closed).toBe(true);

      runtime.start(ID, URL);
      await settle();

      expect(opened).toHaveLength(2);
    });

    it('cancels at once a run not yet handed to its sandbox, which runs nothing once it is ready', async () => {
      const { runtime, opened, set } = setUp();

      set(ID, 1);
      runtime.start(ID, URL);
      runtime.cancel(ID);

      expect(runtime.runs()[0].status).toEqual({ kind: 'cancelled' });

      await settle();
      opened[0].events.message({ type: 'ready' });

      expect(opened[0].posted).toEqual([]);
    });

    it('refuses as aborted the calls the plugin makes once the run is being cancelled', async () => {
      const { runtime, sandbox } = await running();

      runtime.cancel(ID);
      sandbox.events.message({ type: 'call', run: 1, call: 0, name: 'storage.keys', args: undefined });
      await settle();

      expect(sandbox.posted.at(-1)).toEqual({
        type: 'result',
        call: 0,
        ok: false,
        error: { name: 'AbortError', message: 'The run of this call is over' },
      });
    });

    it('does nothing for a plugin with no run going on', async () => {
      const { runtime, sandbox } = await running();

      sandbox.events.message({ type: 'returned', run: 1 });
      runtime.cancel(ID);
      runtime.cancel('example.other');

      expect(sandbox.posted).toEqual([{ type: 'run', run: 1, url: URL, ...TEXTS }]);
      expect(runtime.runs()[0].status).toEqual({ kind: 'finished' });
    });
  });

  describe('idling', () => {
    it('closes a sandbox once it has had no run in it for a minute', async () => {
      const { sandbox } = await running();

      sandbox.events.message({ type: 'returned', run: 1 });
      await vi.advanceTimersByTimeAsync(59_999);

      expect(sandbox.closed).toBe(false);

      await vi.advanceTimersByTimeAsync(1);

      expect(sandbox.closed).toBe(true);
    });

    it('keeps a sandbox open while a run goes on in it, and counts the minute from the end of its last run', async () => {
      const { runtime, sandbox } = await running();

      sandbox.events.message({ type: 'returned', run: 1 });
      await vi.advanceTimersByTimeAsync(30_000);
      runtime.start(ID, URL);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(sandbox.closed).toBe(false);

      sandbox.events.message({ type: 'returned', run: 2 });
      await vi.advanceTimersByTimeAsync(59_999);

      expect(sandbox.closed).toBe(false);

      await vi.advanceTimersByTimeAsync(1);

      expect(sandbox.closed).toBe(true);
      expect(runtime.runs()[0].status).toEqual({ kind: 'finished' });
    });

    it('closes a sandbox that loads with no run left waiting for it', async () => {
      const { runtime, opened, set } = setUp();

      set(ID, 1);
      runtime.start(ID, URL);
      runtime.cancel(ID);
      await settle();
      opened[0].events.message({ type: 'ready' });
      await vi.advanceTimersByTimeAsync(60_000);

      expect(opened[0].closed).toBe(true);
    });
  });

  describe('DevTools', () => {
    it('refuses them for a plugin that may not run, or one not loaded from a folder', async () => {
      const { runtime, opened, set } = setUp();

      expect(() => runtime.openDevTools(ID)).toThrow(`The plugin ${ID} may not run`);

      set(ID, 1, 'archive');

      expect(() => runtime.openDevTools(ID)).toThrow(`The plugin ${ID} is not loaded from a folder`);

      await settle();

      expect(opened).toEqual([]);
    });

    it('opens the sandbox of a plugin that has none with them in front, and keeps it open with no run in it', async () => {
      const { runtime, opened, set } = setUp();

      set(ID, 1);
      runtime.openDevTools(ID);
      await settle();

      expect(opened).toHaveLength(1);
      expect(opened[0].devTools).toEqual({ activate: true });

      opened[0].events.message({ type: 'ready' });
      await vi.advanceTimersByTimeAsync(120_000);

      expect(opened[0].posted).toEqual([]);
      expect(opened[0].closed).toBe(false);
      expect(runtime.runs()).toEqual([]);
    });

    it('closes the sandbox a minute after they are closed', async () => {
      const { runtime, opened, set } = setUp();

      set(ID, 1);
      runtime.openDevTools(ID);
      await settle();
      opened[0].events.message({ type: 'ready' });
      opened[0].events.devToolsClosed();
      await vi.advanceTimersByTimeAsync(59_999);

      expect(opened[0].closed).toBe(false);

      await vi.advanceTimersByTimeAsync(1);

      expect(opened[0].closed).toBe(true);
    });

    it('shows them on the sandbox a run opened, and keeps the sandbox open past its minute with no run', async () => {
      const { runtime, opened, sandbox } = await running();

      runtime.openDevTools(ID);
      sandbox.events.message({ type: 'returned', run: 1 });
      await vi.advanceTimersByTimeAsync(120_000);

      expect(opened).toHaveLength(1);
      expect(sandbox.devToolsShown).toBe(1);
      expect(sandbox.closed).toBe(false);
    });

    it('shows them on a sandbox still opening once it is open', async () => {
      const { runtime, opened, set } = setUp();

      set(ID, 1);
      runtime.start(ID, URL);
      runtime.openDevTools(ID);
      await settle();

      expect(opened).toHaveLength(1);
      expect(opened[0].devTools).toBeUndefined();
      expect(opened[0].devToolsShown).toBe(1);
    });

    it("gives the plugin's code no limit to load in while they are open, and ten seconds once they are closed", async () => {
      const { runtime, opened, set } = setUp();

      set(ID, 1);
      runtime.start(ID, URL);
      runtime.openDevTools(ID);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(runtime.runs()[0].status.kind).toBe('running');

      opened[0].events.devToolsClosed();
      await vi.advanceTimersByTimeAsync(9_999);

      expect(runtime.runs()[0].status.kind).toBe('running');

      await vi.advanceTimersByTimeAsync(1);

      expect(runtime.runs()[0].status).toEqual({ kind: 'stopped', reason: 'timed-out' });
      expect(opened[0].closed).toBe(true);
    });

    it("keeps open, while they are open, a sandbox the plugin's code failed to load in, failing every run in it", async () => {
      const { runtime, opened, set } = setUp();
      const error = { name: 'SyntaxError', message: 'Unexpected token' };

      set(ID, 1);
      runtime.openDevTools(ID);
      runtime.start(ID, URL);
      await settle();
      opened[0].events.message({ type: 'load-failed', error });

      expect(runtime.runs()[0].status).toEqual({ kind: 'failed', error });
      expect(opened[0].closed).toBe(false);

      runtime.start(ID, URL);
      await settle();

      expect(runtime.runs()[0].status).toEqual({ kind: 'failed', error });
      expect(opened).toHaveLength(1);

      opened[0].events.devToolsClosed();

      expect(opened[0].closed).toBe(true);
    });

    it('opens the next sandbox of a plugin read again with them, leaving the focus where it is', async () => {
      const { runtime, opened, sandbox, set } = await running();

      runtime.openDevTools(ID);
      set(ID, 2);
      await settle();

      expect(runtime.runs()[0].status).toEqual({ kind: 'stopped', reason: 'changed' });
      expect(sandbox.closed).toBe(true);
      expect(opened).toHaveLength(2);
      expect(opened[1].devTools).toEqual({ activate: false });

      sandbox.events.devToolsClosed();
      opened[1].events.message({ type: 'ready' });
      await vi.advanceTimersByTimeAsync(120_000);

      expect(opened[1].closed).toBe(false);
    });

    it.each([
      ['may no longer run', undefined, 'folder'],
      ['is loaded from an archive now', 2, 'archive'],
    ] as const)('closes them, and forgets them, once their plugin %s', async (_case, revision, source) => {
      const { runtime, opened, sandbox, set } = await running();

      runtime.openDevTools(ID);
      set(ID, revision, source);
      await settle();
      set(ID, 3);
      await settle();

      expect(sandbox.closed).toBe(true);
      expect(opened).toHaveLength(1);
    });

    it('forgets them once their sandbox goes away', async () => {
      const { runtime, opened, sandbox, set } = await running();

      runtime.openDevTools(ID);
      sandbox.events.gone();
      set(ID, 2);
      await settle();

      expect(opened).toHaveLength(1);
    });
  });
});
