import { describe, expect, it, vi } from 'vitest';

import type { HostBridge } from '../../shared/ipc/bridge';
import type { State, StateChange, StateSnapshot } from '../../shared/ipc/contract';
import type { InstalledPlugin } from '../../shared/ipc/plugins';

import { connectMirror } from './mirror';

const app = { name: 'Wissel', version: '0.0.0' };
const newerApp = { name: 'Wissel', version: '0.1.0' };
const newestApp = { name: 'Wissel', version: '0.2.0' };

const plugin: InstalledPlugin = {
  id: 'example.archive',
  source: { kind: 'archive' },
  enabled: true,
  details: { name: 'Internet Archive', description: 'Saves what archive.org holds', version: '1.2.0' },
  status: { kind: 'ready' },
  hasSettings: false,
  signIn: [],
  revision: 1,
};

function snapshotAt(revision: number, value = app): StateSnapshot {
  return {
    app: { revision, value },
    plugins: { revision, value: [] },
    runs: { revision, value: [] },
    pickers: { revision, value: [] },
    remembered: { revision, value: [] },
    signIns: { revision, value: [] },
    queue: { revision, value: { count: 0, changes: 0 } },
    transfers: { revision, value: [] },
    history: { revision, value: { count: 0, retryable: 0, changes: 0 } },
    downloadsPanel: { revision, value: { open: false, height: null } },
  };
}

function changeAt(revision: number, value: State['app']): StateChange {
  return { slice: 'app', revision, value };
}

/** A stand-in for the main process: the test decides when the snapshot arrives and sends changes when it likes. */
function fakeMainProcess() {
  const listeners: Array<(change: StateChange) => void> = [];
  let answer: ((snapshot: StateSnapshot) => void) | undefined;
  const invoke = vi.fn(() => new Promise<StateSnapshot>((resolve) => (answer = resolve)));
  const on = vi.fn((_channel: string, listener: (change: StateChange) => void) => {
    listeners.push(listener);

    return vi.fn();
  });

  return {
    bridge: { invoke, on } as unknown as HostBridge,
    invoke,
    on,
    answer: (snapshot: StateSnapshot) => answer?.(snapshot),
    send: (change: StateChange) => listeners.forEach((listener) => listener(change)),
  };
}

describe('connectMirror', () => {
  it('builds the store from the snapshot', async () => {
    const main = fakeMainProcess();
    const connecting = connectMirror(main.bridge);

    main.answer(snapshotAt(0));

    expect((await connecting).getState()).toEqual({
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
    });
  });

  it('subscribes to the changes before it asks for the snapshot', async () => {
    const main = fakeMainProcess();
    const connecting = connectMirror(main.bridge);

    main.answer(snapshotAt(0));
    await connecting;

    expect(main.on).toHaveBeenCalledWith('state:changed', expect.any(Function));
    expect(main.invoke).toHaveBeenCalledWith('state:snapshot', undefined);
    expect(main.on.mock.invocationCallOrder[0]).toBeLessThan(main.invoke.mock.invocationCallOrder[0]);
  });

  it('applies a change that arrives before the snapshot and is newer than it', async () => {
    const main = fakeMainProcess();
    const connecting = connectMirror(main.bridge);

    main.send(changeAt(2, newerApp));
    main.answer(snapshotAt(1));

    expect((await connecting).getState()).toEqual({
      app: newerApp,
      plugins: [],
      runs: [],
      pickers: [],
      remembered: [],
      signIns: [],
      queue: { count: 0, changes: 0 },
      transfers: [],
      history: { count: 0, retryable: 0, changes: 0 },
      downloadsPanel: { open: false, height: null },
    });
  });

  it('drops a change that arrives before the snapshot and is already in it', async () => {
    const main = fakeMainProcess();
    const connecting = connectMirror(main.bridge);

    main.send(changeAt(1, app));
    main.answer(snapshotAt(2, newerApp));

    expect((await connecting).getState()).toEqual({
      app: newerApp,
      plugins: [],
      runs: [],
      pickers: [],
      remembered: [],
      signIns: [],
      queue: { count: 0, changes: 0 },
      transfers: [],
      history: { count: 0, retryable: 0, changes: 0 },
      downloadsPanel: { open: false, height: null },
    });
  });

  it('applies the changes that arrive after the snapshot', async () => {
    const main = fakeMainProcess();
    const connecting = connectMirror(main.bridge);

    main.answer(snapshotAt(0));
    const store = await connecting;

    main.send(changeAt(1, newerApp));
    main.send(changeAt(2, newestApp));

    expect(store.getState()).toEqual({
      app: newestApp,
      plugins: [],
      runs: [],
      pickers: [],
      remembered: [],
      signIns: [],
      queue: { count: 0, changes: 0 },
      transfers: [],
      history: { count: 0, retryable: 0, changes: 0 },
      downloadsPanel: { open: false, height: null },
    });
  });

  it('drops a change older than the one the store holds', async () => {
    const main = fakeMainProcess();
    const connecting = connectMirror(main.bridge);

    main.answer(snapshotAt(0));
    const store = await connecting;

    main.send(changeAt(2, newestApp));
    main.send(changeAt(1, newerApp));

    expect(store.getState()).toEqual({
      app: newestApp,
      plugins: [],
      runs: [],
      pickers: [],
      remembered: [],
      signIns: [],
      queue: { count: 0, changes: 0 },
      transfers: [],
      history: { count: 0, retryable: 0, changes: 0 },
      downloadsPanel: { open: false, height: null },
    });
  });

  it('applies a change to the plugins, their slice whole, and leaves the other slices as they are', async () => {
    const main = fakeMainProcess();
    const connecting = connectMirror(main.bridge);

    main.answer(snapshotAt(0));
    const store = await connecting;

    main.send({ slice: 'plugins', revision: 1, value: [plugin] });

    expect(store.getState()).toEqual({
      app,
      plugins: [plugin],
      runs: [],
      pickers: [],
      remembered: [],
      signIns: [],
      queue: { count: 0, changes: 0 },
      transfers: [],
      history: { count: 0, retryable: 0, changes: 0 },
      downloadsPanel: { open: false, height: null },
    });
  });
});
