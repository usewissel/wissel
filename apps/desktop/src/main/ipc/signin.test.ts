import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import type { Mirror } from './mirror';
import { handleSignInCalls, mirrorSignIns } from './signin';

const ID = 'example.archive';

/** The sign-in calls registered with a stand-in for `ipcMain` and for the sign-in. */
function setUp() {
  const handle = vi.fn();
  const signIn = {
    open: vi.fn(() => Promise.resolve()),
    skip: vi.fn(),
    signOut: vi.fn(() => Promise.resolve()),
  };

  handleSignInCalls({ handle } as unknown as Pick<IpcMain, 'handle'>, () => true, signIn);

  const invoke = (channel: string, args?: unknown): unknown => {
    const call = handle.mock.calls.find(([registered]) => registered === channel);

    return call?.[1]({ senderFrame: null } as IpcMainInvokeEvent, args);
  };

  return { signIn, invoke };
}

describe('handleSignInCalls', () => {
  it("opens a plugin's sign-in window at its first sign-in page, or at the page asked for", async () => {
    const { signIn, invoke } = setUp();

    await invoke('sign-in:open', { id: ID });
    await invoke('sign-in:open', { id: ID, page: 'https://archive.org/account/login' });

    expect(signIn.open.mock.calls).toEqual([
      [ID, undefined],
      [ID, 'https://archive.org/account/login'],
    ]);
  });

  it("declines a plugin's request that the user sign in", () => {
    const { signIn, invoke } = setUp();

    invoke('sign-in:skip', { token: 'a-token' });

    expect(signIn.skip).toHaveBeenCalledWith('a-token');
  });

  it('signs a plugin out', async () => {
    const { signIn, invoke } = setUp();

    await invoke('sign-in:sign-out', { id: ID });

    expect(signIn.signOut).toHaveBeenCalledWith(ID);
  });

  it.each([
    ['sign-in:open', { id: ID, page: 1 }],
    ['sign-in:open', { id: ID, url: 'https://archive.org/account/login' }],
    ['sign-in:sign-out', { id: ID, page: 'https://archive.org/account/login' }],
    ['sign-in:skip', { id: ID }],
  ])('refuses %s with %j', (channel, args) => {
    const { signIn, invoke } = setUp();

    expect(() => invoke(channel, args)).toThrow(new RegExp(`^Refused ${channel}: `));
    expect(signIn.open).not.toHaveBeenCalled();
    expect(signIn.skip).not.toHaveBeenCalled();
    expect(signIn.signOut).not.toHaveBeenCalled();
  });
});

describe('mirrorSignIns', () => {
  it('sends the requests to sign in whole at every change to them', () => {
    const requests = [{ token: 'a-token', plugin: ID, page: 'https://archive.org/account/login' }];
    const listeners: (() => void)[] = [];
    const mirror = { set: vi.fn() };

    mirrorSignIns(mirror as unknown as Mirror, {
      requests: () => requests,
      onChange(listener) {
        listeners.push(listener);

        return () => undefined;
      },
    });
    listeners.forEach((listener) => listener());

    expect(mirror.set).toHaveBeenCalledWith('signIns', requests);
  });
});
