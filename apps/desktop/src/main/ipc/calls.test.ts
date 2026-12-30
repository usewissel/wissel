import type { IpcMain, IpcMainInvokeEvent, WebFrameMain } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import { handleCall } from './calls';

const hostFrame = { processId: 4, routingId: 1 } as unknown as WebFrameMain;
const otherFrame = { processId: 5, routingId: 1 } as unknown as WebFrameMain;

const snapshot = {
  app: { revision: 0, value: { name: 'Wissel', version: '0.0.0' } },
  plugins: { revision: 0, value: [] },
  runs: { revision: 0, value: [] },
  pickers: { revision: 0, value: [] },
  remembered: { revision: 0, value: [] },
  signIns: { revision: 0, value: [] },
  queue: { revision: 0, value: { count: 0, changes: 0 } },
  transfers: { revision: 0, value: [] },
  history: { revision: 0, value: { count: 0, retryable: 0, changes: 0 } },
  downloadsPanel: { revision: 0, value: { open: false, height: null } },
};

function registerSnapshot() {
  const handle = vi.fn();
  const handler = vi.fn(() => snapshot);

  handleCall(
    { handle } as unknown as Pick<IpcMain, 'handle'>,
    'state:snapshot',
    (frame) => frame === hostFrame,
    handler
  );

  const [[channel, listener]] = handle.mock.calls;
  const invoke = (senderFrame: WebFrameMain | null, args: unknown): unknown =>
    listener({ senderFrame } as IpcMainInvokeEvent, args);

  return { channel, handler, invoke };
}

describe('handleCall', () => {
  it('handles its channel', () => {
    expect(registerSnapshot().channel).toBe('state:snapshot');
  });

  it('answers a call from the host interface with what the handler returns', () => {
    const { handler, invoke } = registerSnapshot();

    expect(invoke(hostFrame, undefined)).toBe(snapshot);
    expect(handler).toHaveBeenCalledWith(undefined);
  });

  it.each([
    ['a frame that is not the host interface', otherFrame],
    ['a frame that is gone', null],
  ])('refuses a call from %s', (_case, sender) => {
    const { handler, invoke } = registerSnapshot();

    expect(() => invoke(sender, undefined)).toThrow(
      'Refused state:snapshot: the call does not come from the host interface'
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([42, 'snapshot', {}, null])('refuses the argument %j, which does not parse', (args) => {
    const { handler, invoke } = registerSnapshot();

    expect(() => invoke(hostFrame, args)).toThrow(/^Refused state:snapshot: ✖ /);
    expect(handler).not.toHaveBeenCalled();
  });

  it('checks the sender before the argument', () => {
    const { invoke } = registerSnapshot();

    expect(() => invoke(otherFrame, 42)).toThrow('the call does not come from the host interface');
  });
});
