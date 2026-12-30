import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import type { StateChange } from '../../shared/ipc/contract';
import type { Run } from '../runtime';

import { createMirror } from './mirror';
import { handleRunCalls, mirrorRuns } from './runs';

const app = { name: 'Wissel', version: '0.1.0' };

const ID = 'example.archive';
const URL = 'https://archive.org/details/film';

const run: Run = { plugin: ID, url: URL, status: { kind: 'running', progress: null, cancelling: false } };

describe('mirrorRuns', () => {
  it('sends the slice of the runs whole whenever they change', () => {
    const changes: StateChange[] = [];
    const mirror = createMirror(
      {
        app,
        plugins: [],
        runs: [],
        pickers: [],
        remembered: [],
        signIns: [],
        queue: { count: 0, changes: 0 },
        transfers: [],
        history: { count: 0, retryable: 0, changes: 0 },
        downloadsPanel: { open: false, height: null },
      },
      (change) => changes.push(change)
    );
    let runs: Run[] = [];
    let announce = (): void => undefined;

    mirrorRuns(mirror, {
      runs: () => runs,
      onChange(listener) {
        announce = listener;

        return () => undefined;
      },
    });
    runs = [run];
    announce();

    expect(changes).toEqual([{ slice: 'runs', revision: 1, value: [run] }]);
    expect(mirror.snapshot().runs).toEqual({ revision: 1, value: [run] });
  });
});

/** The run calls registered with a stand-in for `ipcMain` and for the runtime, `fitting` being the plugins that fit. */
function setUp(fitting: string[]) {
  const handle = vi.fn();
  const runtime = { start: vi.fn(), cancel: vi.fn(), dismiss: vi.fn(), openDevTools: vi.fn() };

  handleRunCalls({ handle } as unknown as Pick<IpcMain, 'handle'>, () => true, runtime, { match: () => fitting });

  const invoke = (channel: string, args?: unknown): unknown => {
    const call = handle.mock.calls.find(([registered]) => registered === channel);

    return call?.[1]({ senderFrame: null } as IpcMainInvokeEvent, args);
  };

  return { runtime, invoke };
}

describe('handleRunCalls', () => {
  it('hands the link to a plugin whose match patterns fit it', () => {
    const { runtime, invoke } = setUp(['example.other', ID]);

    invoke('runs:start', { id: ID, url: URL });

    expect(runtime.start).toHaveBeenCalledWith(ID, URL);
  });

  it('refuses to hand the link to a plugin whose match patterns do not fit it', () => {
    const { runtime, invoke } = setUp(['example.other']);

    expect(() => invoke('runs:start', { id: ID, url: URL })).toThrow(
      `Refused runs:start: the match patterns of ${ID} do not fit the link`
    );
    expect(runtime.start).not.toHaveBeenCalled();
  });

  it('refuses what is not a link', () => {
    const { runtime, invoke } = setUp([ID]);

    expect(() => invoke('runs:start', { id: ID, url: 'file:///etc/passwd' })).toThrow(/^Refused runs:start: /);
    expect(runtime.start).not.toHaveBeenCalled();
  });

  it.each([
    ['runs:cancel', 'cancel'],
    ['runs:dismiss', 'dismiss'],
    ['runs:devtools', 'openDevTools'],
  ] as const)('passes %s for a plugin to the runtime', (channel, method) => {
    const { runtime, invoke } = setUp([]);

    invoke(channel, { id: ID });

    expect(runtime[method]).toHaveBeenCalledWith(ID);
  });

  it('refuses DevTools as the runtime refuses them', () => {
    const { runtime, invoke } = setUp([]);

    runtime.openDevTools.mockImplementation(() => {
      throw new Error(`The plugin ${ID} is not loaded from a folder`);
    });

    expect(() => invoke('runs:devtools', { id: ID })).toThrow(`The plugin ${ID} is not loaded from a folder`);
  });
});
