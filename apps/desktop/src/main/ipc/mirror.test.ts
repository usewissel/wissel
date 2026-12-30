import { describe, expect, it } from 'vitest';

import type { StateChange } from '../../shared/ipc/contract';

import { createMirror } from './mirror';

const app = { name: 'Wissel', version: '0.0.0' };
const updatedApp = { name: 'Wissel', version: '0.1.0' };

function setUp() {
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

  return { changes, mirror };
}

describe('createMirror', () => {
  it('holds every slice at revision 0 and announces nothing at first', () => {
    const { changes, mirror } = setUp();

    expect(mirror.snapshot()).toEqual({
      app: { revision: 0, value: app },
      plugins: { revision: 0, value: [] },
      runs: { revision: 0, value: [] },
      pickers: { revision: 0, value: [] },
      remembered: { revision: 0, value: [] },
      signIns: { revision: 0, value: [] },
      queue: { revision: 0, value: { count: 0, changes: 0 } },
      transfers: { revision: 0, value: [] },
      history: { revision: 0, value: { count: 0, retryable: 0, changes: 0 } },
      downloadsPanel: { revision: 0, value: { open: false, height: null } },
    });
    expect(changes).toEqual([]);
  });

  it('announces a change with the slice whole and a new revision', () => {
    const { changes, mirror } = setUp();

    mirror.set('app', updatedApp);

    expect(changes).toEqual([{ slice: 'app', revision: 1, value: updatedApp }]);
    expect(mirror.snapshot()).toEqual({
      app: { revision: 1, value: updatedApp },
      plugins: { revision: 0, value: [] },
      runs: { revision: 0, value: [] },
      pickers: { revision: 0, value: [] },
      remembered: { revision: 0, value: [] },
      signIns: { revision: 0, value: [] },
      queue: { revision: 0, value: { count: 0, changes: 0 } },
      transfers: { revision: 0, value: [] },
      history: { revision: 0, value: { count: 0, retryable: 0, changes: 0 } },
      downloadsPanel: { revision: 0, value: { open: false, height: null } },
    });
  });

  it('gives every change a revision above the last one', () => {
    const { changes, mirror } = setUp();

    mirror.set('app', updatedApp);
    mirror.set('app', app);

    expect(changes.map((change) => change.revision)).toEqual([1, 2]);
  });

  it('leaves a snapshot already taken as it was', () => {
    const { mirror } = setUp();
    const snapshot = mirror.snapshot();

    mirror.set('app', updatedApp);

    expect(snapshot).toEqual({
      app: { revision: 0, value: app },
      plugins: { revision: 0, value: [] },
      runs: { revision: 0, value: [] },
      pickers: { revision: 0, value: [] },
      remembered: { revision: 0, value: [] },
      signIns: { revision: 0, value: [] },
      queue: { revision: 0, value: { count: 0, changes: 0 } },
      transfers: { revision: 0, value: [] },
      history: { revision: 0, value: { count: 0, retryable: 0, changes: 0 } },
      downloadsPanel: { revision: 0, value: { open: false, height: null } },
    });
  });
});
