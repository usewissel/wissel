import type { State, StateChange, StateSnapshot } from '../../shared/ipc/contract';

/** The state of the main process that the interface mirrors. */
export interface Mirror {
  /** Every slice with the revision of its last change. */
  snapshot(): StateSnapshot;
  /** Replaces `slice` with `value` under a revision above every earlier one, and announces the change. */
  set<Slice extends keyof State>(slice: Slice, value: State[Slice]): void;
}

/** Holds `initial` as the mirrored state at revision 0, and passes every change to `announce`. */
export function createMirror(initial: State, announce: (change: StateChange) => void): Mirror {
  let revision = 0;
  const slices = Object.fromEntries(
    Object.entries(initial).map(([slice, value]) => [slice, { revision, value }])
  ) as StateSnapshot;

  return {
    snapshot() {
      return { ...slices };
    },
    set(slice, value) {
      revision += 1;
      slices[slice] = { revision, value } as StateSnapshot[typeof slice];
      announce({ slice, revision, value } as StateChange);
    },
  };
}
