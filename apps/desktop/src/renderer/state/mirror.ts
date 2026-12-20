import { createStore } from 'zustand';

import type { HostBridge } from '../../shared/ipc/bridge';
import type { State, StateChange } from '../../shared/ipc/contract';

import type { HostStore } from './store';

type Revisions = Record<keyof State, number>;

interface Mirror {
  store: HostStore;
  revisions: Revisions;
}

/**
 * Builds the store that mirrors the main process's state. It subscribes to the changes first and asks for the snapshot
 * second, then applies a change only if its revision is above the one the store holds for that slice, whether the
 * change arrived before the snapshot or after it. Resolves with the store once the snapshot is in.
 */
export async function connectMirror(bridge: HostBridge): Promise<HostStore> {
  const early: StateChange[] = [];
  let receive = (change: StateChange): void => {
    early.push(change);
  };

  bridge.on('state:changed', (change) => receive(change));

  const snapshot = await bridge.invoke('state:snapshot', undefined);
  const slices = Object.entries(snapshot);
  const store = createStore<State>(
    () => Object.fromEntries(slices.map(([slice, { value }]) => [slice, value])) as State
  );
  const revisions = Object.fromEntries(slices.map(([slice, { revision }]) => [slice, revision])) as Revisions;
  const mirror: Mirror = { store, revisions };

  receive = (change) => applyChange(mirror, change);
  early.forEach(receive);

  return store;
}

function applyChange({ store, revisions }: Mirror, change: StateChange): void {
  if (change.revision <= revisions[change.slice]) {
    return;
  }

  revisions[change.slice] = change.revision;
  store.setState({ [change.slice]: change.value });
}
