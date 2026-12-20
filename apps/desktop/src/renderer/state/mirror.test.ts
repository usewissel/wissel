import { describe, expect, it, vi } from 'vitest';

import type { HostBridge } from '../../shared/ipc/bridge';
import type { StateChange, StateSnapshot } from '../../shared/ipc/contract';

import { connectMirror } from './mirror';

const app = { name: 'Wissel', version: '0.0.0' };
const newerApp = { name: 'Wissel', version: '0.1.0' };
const newestApp = { name: 'Wissel', version: '0.2.0' };

function snapshotAt(revision: number, value = app): StateSnapshot {
  return { app: { revision, value } };
}

function changeAt(revision: number, value: StateChange['value']): StateChange {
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

    expect((await connecting).getState()).toEqual({ app });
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

    expect((await connecting).getState()).toEqual({ app: newerApp });
  });

  it('drops a change that arrives before the snapshot and is already in it', async () => {
    const main = fakeMainProcess();
    const connecting = connectMirror(main.bridge);

    main.send(changeAt(1, app));
    main.answer(snapshotAt(2, newerApp));

    expect((await connecting).getState()).toEqual({ app: newerApp });
  });

  it('applies the changes that arrive after the snapshot', async () => {
    const main = fakeMainProcess();
    const connecting = connectMirror(main.bridge);

    main.answer(snapshotAt(0));
    const store = await connecting;

    main.send(changeAt(1, newerApp));
    main.send(changeAt(2, newestApp));

    expect(store.getState()).toEqual({ app: newestApp });
  });

  it('drops a change older than the one the store holds', async () => {
    const main = fakeMainProcess();
    const connecting = connectMirror(main.bridge);

    main.answer(snapshotAt(0));
    const store = await connecting;

    main.send(changeAt(2, newestApp));
    main.send(changeAt(1, newerApp));

    expect(store.getState()).toEqual({ app: newestApp });
  });
});
