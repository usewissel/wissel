import { createContext, use } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';

import type { State } from '../../shared/ipc/contract';

/** The interface's state: the mirror of the main process's state. */
export type HostState = State;

export type HostStore = StoreApi<HostState>;

/** Holds the store the interface renders from, once the mirror has its snapshot. */
export const HostStoreContext = createContext<HostStore | null>(null);

/** Reads `selector` of the interface's state and re-renders when it changes. */
export function useHostStore<T>(selector: (state: HostState) => T): T {
  const store = use(HostStoreContext);

  if (!store) {
    throw new Error('useHostStore is called outside HostStoreContext');
  }

  return useStore(store, selector);
}
