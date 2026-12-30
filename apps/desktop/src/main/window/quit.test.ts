import type { App, PowerMonitor } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { guardQuit } from './quit';
import type { UnfinishedDownloads } from './quit';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * An app guarded by `guardQuit` with `unfinished` downloads, whose question the test answers: the quits the test asks
 * for, the system's word that it shuts down, and the questions asked.
 */
function guarded(unfinished: UnfinishedDownloads) {
  const listeners = new Map<string, (event: { preventDefault: () => void }) => void>();
  const app = {
    on: vi.fn((name: string, listener: (event: { preventDefault: () => void }) => void) =>
      listeners.set(name, listener)
    ),
    quit: vi.fn(),
  };
  const shutdownListeners: (() => void)[] = [];
  const powerMonitor = { on: vi.fn((_name: string, listener: () => void) => shutdownListeners.push(listener)) };
  const answers: ((quit: boolean) => void)[] = [];
  const ask = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        answers.push(resolve);
      })
  );

  guardQuit({
    app: app as unknown as Pick<App, 'on' | 'quit'>,
    powerMonitor: powerMonitor as unknown as Pick<PowerMonitor, 'on'>,
    unfinished: () => unfinished,
    ask,
  });

  return {
    app,
    ask,
    /** Asks the app to quit, and tells whether the guard kept it from quitting. */
    quit(): boolean {
      const preventDefault = vi.fn();

      listeners.get('before-quit')?.({ preventDefault });

      return preventDefault.mock.calls.length > 0;
    },
    shutDown: () => shutdownListeners.forEach((listener) => listener()),
    answer: async (quit: boolean) => {
      answers.shift()?.(quit);
      await vi.runAllTimersAsync();
    },
  };
}

describe('guardQuit', () => {
  it('lets the app quit while no download is over', () => {
    const app = guarded({ downloading: 0, waiting: 0 });

    expect(app.quit()).toBe(false);
    expect(app.ask).not.toHaveBeenCalled();
  });

  it('asks the user while downloads are not over, and keeps the app when they say not to quit', async () => {
    const app = guarded({ downloading: 3, waiting: 1997 });

    expect(app.quit()).toBe(true);
    expect(app.ask).toHaveBeenCalledWith({ downloading: 3, waiting: 1997 });

    await app.answer(false);

    expect(app.app.quit).not.toHaveBeenCalled();
    expect(app.quit()).toBe(true);
    expect(app.ask).toHaveBeenCalledTimes(2);
  });

  it('quits once the user says to, without asking again', async () => {
    const app = guarded({ downloading: 1, waiting: 0 });

    app.quit();
    await app.answer(true);

    expect(app.app.quit).toHaveBeenCalledOnce();
    expect(app.quit()).toBe(false);
    expect(app.ask).toHaveBeenCalledOnce();
  });

  it('asks once at a time, keeping the app from quitting while the question is open', () => {
    const app = guarded({ downloading: 1, waiting: 5 });

    expect(app.quit()).toBe(true);
    expect(app.quit()).toBe(true);
    expect(app.ask).toHaveBeenCalledOnce();
  });

  it('quits without asking within a minute after the system says it shuts down, and asks again after', () => {
    const app = guarded({ downloading: 2, waiting: 0 });

    app.shutDown();
    vi.advanceTimersByTime(59_999);

    expect(app.quit()).toBe(false);

    vi.advanceTimersByTime(1);

    expect(app.quit()).toBe(true);
    expect(app.ask).toHaveBeenCalledOnce();
  });
});
