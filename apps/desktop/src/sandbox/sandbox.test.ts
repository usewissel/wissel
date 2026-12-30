import { isHostError } from '@wissel/sdk';
import type { Context } from '@wissel/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import type { HostMessage, SandboxMessage } from '../shared/sandbox/messages';

import { startSandbox } from './sandbox';
import type { ImportModule } from './sandbox';

const URL = 'https://archive.org/details/film';

/** The plugin's texts every run of the test comes with. */
const TEXTS = { locale: 'ru', texts: { 'picker.title': 'Сохранить {title}' } };

const ports: MessagePort[] = [];

/** The sandbox's console, which takes what the loader logs there in place of the test's output. */
let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();

  for (const port of ports.splice(0)) {
    port.close();
  }
});

/**
 * A sandbox started over a channel whose other end, the main process's, the test plays. The plugin's code at
 * `dist/my plugin.js` exports `exported` by default, unless the test imports it its own way.
 */
function started(exported: unknown, importModule?: ImportModule) {
  const { port1, port2 } = new MessageChannel();
  const imported: string[] = [];
  const received: SandboxMessage[] = [];
  const waiting: ((message: SandboxMessage) => void)[] = [];

  ports.push(port1, port2);
  port2.onmessage = ({ data }: MessageEvent<SandboxMessage>) => {
    const next = waiting.shift();

    if (next) {
      next(data);
    } else {
      received.push(data);
    }
  };

  void startSandbox(
    port1,
    'dist/my plugin.js',
    importModule ??
      ((url) => {
        imported.push(url);

        return Promise.resolve({ default: exported });
      })
  );

  return {
    imported,
    send: (message: HostMessage) => port2.postMessage(message),
    /** The next message the sandbox sends. */
    next(): Promise<SandboxMessage> {
      const message = received.shift();

      return message ? Promise.resolve(message) : new Promise((resolve) => waiting.push(resolve));
    },
  };
}

/** A sandbox of a plugin whose `handle` is `handle`, once it says it is ready. */
async function ready(handle: (url: string, ctx: Context) => Promise<unknown>) {
  const sandbox = started({ handle });

  expect(await sandbox.next()).toEqual({ type: 'ready' });

  return sandbox;
}

describe('startSandbox', () => {
  it("imports the plugin's code from its path on the plugin's origin, and says it is ready", async () => {
    const sandbox = await ready(() => Promise.resolve());

    expect(sandbox.imported).toEqual(['/dist/my%20plugin.js']);
  });

  it("says why the plugin's code could not be loaded", async () => {
    const broken = started(undefined, () => Promise.reject(new SyntaxError('Unexpected token')));
    const empty = started({});

    expect(await broken.next()).toEqual({
      type: 'load-failed',
      error: { name: 'SyntaxError', message: 'Unexpected token' },
    });
    expect(await empty.next()).toEqual({
      type: 'load-failed',
      error: { name: 'TypeError', message: "The plugin's code exports no handle in its default export" },
    });
  });

  it("runs handle with the link, tells that it returned, then aborts the run's signal", async () => {
    const runs: { url: string; ctx: Context }[] = [];
    const sandbox = await ready((url, ctx) => {
      runs.push({ url, ctx });

      return Promise.resolve();
    });

    sandbox.send({ type: 'run', run: 1, url: URL, ...TEXTS });

    expect(await sandbox.next()).toEqual({ type: 'returned', run: 1 });
    expect(runs).toMatchObject([{ url: URL }]);
    expect(runs[0].ctx.signal.aborted).toBe(true);
  });

  it("gives each run's context the plugin's texts the run comes with", async () => {
    const titles: string[] = [];
    const sandbox = await ready((_url, ctx) => {
      titles.push(`${ctx.locale}: ${ctx.text('picker.title', { title: 'фильм' })}`);

      return Promise.resolve();
    });

    sandbox.send({ type: 'run', run: 1, url: URL, ...TEXTS });
    await sandbox.next();
    sandbox.send({ type: 'run', run: 2, url: URL, locale: 'en', texts: { 'picker.title': 'Save {title}' } });
    await sandbox.next();

    expect(titles).toEqual(['ru: Сохранить фильм', 'en: Save фильм']);
  });

  it('tells the summary handle resolved with, and none for an empty text', async () => {
    const sandbox = await ready((url) => Promise.resolve(url.endsWith('empty') ? '' : 'Queued 3 tracks\nAll new'));

    sandbox.send({ type: 'run', run: 1, url: URL, ...TEXTS });
    sandbox.send({ type: 'run', run: 2, url: `${URL}/empty`, ...TEXTS });

    expect(await sandbox.next()).toEqual({ type: 'returned', run: 1, summary: 'Queued 3 tracks\nAll new' });
    expect(await sandbox.next()).toEqual({ type: 'returned', run: 2 });
  });

  it.each([
    [3, 'a value of the type number'],
    [null, 'null'],
    [['Queued 3 tracks'], 'an array'],
    [{ summary: 'Queued 3 tracks' }, 'a value of the type object'],
  ])('fails a run whose handle resolved with %j, which is no text, as a TypeError', async (value, described) => {
    const sandbox = await ready(() => Promise.resolve(value));

    sandbox.send({ type: 'run', run: 1, url: URL, ...TEXTS });

    expect(await sandbox.next()).toEqual({
      type: 'threw',
      run: 1,
      error: { name: 'TypeError', message: `handle resolved with ${described}, where a summary is a text or nothing` },
    });
  });

  it('tells what handle threw, whether an error or anything else', async () => {
    const sandbox = await ready((url) =>
      Promise.reject(url.endsWith('error') ? new RangeError('No such film') : 'No film')
    );

    sandbox.send({ type: 'run', run: 1, url: `${URL}/error`, ...TEXTS });
    sandbox.send({ type: 'run', run: 2, url: URL, ...TEXTS });

    expect(await sandbox.next()).toEqual({
      type: 'threw',
      run: 1,
      error: { name: 'RangeError', message: 'No such film' },
    });
    expect(await sandbox.next()).toEqual({ type: 'threw', run: 2, error: { name: 'Error', message: 'No film' } });
  });

  it("logs to the sandbox's console what kept the plugin's code from loading, and what handle threw", async () => {
    const loadError = new SyntaxError('Unexpected token');
    const handleError = new RangeError('No such film');
    const broken = started(undefined, () => Promise.reject(loadError));
    const sandbox = await ready(() => Promise.reject(handleError));

    await broken.next();
    sandbox.send({ type: 'run', run: 1, url: URL, ...TEXTS });
    await sandbox.next();

    expect(consoleError.mock.calls).toEqual([
      ["The plugin's code could not be loaded:", loadError],
      ['handle threw:', handleError],
    ]);
  });

  it("carries the run's calls and progress to the host, and resolves a call with the host's answer", async () => {
    let keys: string[] = [];
    const sandbox = await ready(async (_url, ctx) => {
      ctx.progress({ fraction: 0.5 });
      keys = await ctx.storage.keys();
    });

    sandbox.send({ type: 'run', run: 1, url: URL, ...TEXTS });

    expect(await sandbox.next()).toEqual({ type: 'progress', run: 1, progress: { fraction: 0.5 } });
    expect(await sandbox.next()).toEqual({ type: 'call', run: 1, call: 0, name: 'storage.keys', args: undefined });

    sandbox.send({ type: 'result', call: 0, ok: true, value: ['offered'] });

    expect(await sandbox.next()).toEqual({ type: 'returned', run: 1 });
    expect(keys).toEqual(['offered']);
  });

  it("rejects a call with the host's refusal, rebuilt as a HostError or an AbortError", async () => {
    const errors: unknown[] = [];
    const sandbox = await ready(async (_url, ctx) => {
      for (const call of [ctx.storage.get(''), ctx.storage.keys()]) {
        await call.catch((error: unknown) => errors.push(error));
      }
    });
    const issues = [{ path: [], message: 'Too small: expected string to have >=1 characters' }];

    sandbox.send({ type: 'run', run: 1, url: URL, ...TEXTS });
    await sandbox.next();
    sandbox.send({
      type: 'result',
      call: 0,
      ok: false,
      error: { name: 'HostError', code: 'invalid', message: 'ctx.storage.get was refused', issues },
    });
    await sandbox.next();
    sandbox.send({ type: 'result', call: 1, ok: false, error: { name: 'AbortError', message: 'The run is over' } });

    expect(await sandbox.next()).toEqual({ type: 'returned', run: 1 });
    expect(isHostError(errors[0])).toBe(true);
    expect(errors[0]).toMatchObject({ code: 'invalid', message: 'ctx.storage.get was refused', issues });
    expect(errors[1]).toBeInstanceOf(DOMException);
    expect(errors[1]).toMatchObject({ name: 'AbortError', message: 'The run is over' });
  });

  it('aborts the signal of a run the host cancels, and rejects its calls still waiting, as aborted', async () => {
    let signal: AbortSignal | undefined;
    const sandbox = await ready((_url, ctx) => {
      signal = ctx.signal;

      return ctx.storage.keys().then(() => undefined);
    });

    sandbox.send({ type: 'run', run: 1, url: URL, ...TEXTS });

    expect(await sandbox.next()).toMatchObject({ type: 'call', run: 1, call: 0 });

    sandbox.send({ type: 'cancel', run: 1 });

    expect(await sandbox.next()).toEqual({
      type: 'threw',
      run: 1,
      error: { name: 'AbortError', message: 'The run was cancelled' },
    });
    expect(signal?.aborted).toBe(true);
    expect(signal?.reason).toMatchObject({ name: 'AbortError' });

    sandbox.send({ type: 'result', call: 0, ok: true, value: ['late'] });
    sandbox.send({ type: 'run', run: 2, url: URL, ...TEXTS });

    expect(await sandbox.next()).toMatchObject({ type: 'call', run: 2, call: 1 });
  });

  it('refuses as invalid a call whose arguments cannot be sent, and drops progress that cannot be', async () => {
    const errors: unknown[] = [];
    const sandbox = await ready(async (_url, ctx) => {
      ctx.progress({ fraction: () => 0.5 } as never);
      await ctx.storage.set('later', (() => 1) as never).catch((error: unknown) => errors.push(error));
    });

    sandbox.send({ type: 'run', run: 1, url: URL, ...TEXTS });

    expect(await sandbox.next()).toEqual({ type: 'returned', run: 1 });
    expect(isHostError(errors[0])).toBe(true);
    expect(errors[0]).toMatchObject({
      code: 'invalid',
      message: expect.stringMatching(/^ctx\.storage\.set was refused: its arguments cannot be sent to the host/),
    });
  });
});
