import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import type { StateChange } from '../../shared/ipc/contract';
import type { OpenPicker, RememberedChoice } from '../picker';

import { createMirror } from './mirror';
import { handlePickerCalls, mirrorPickers } from './pickers';

const app = { name: 'Wissel', version: '0.1.0' };

const ID = 'example.archive';

const TOKEN = '5f0c2a9e-7d1b-4c3a-9e8f-0a1b2c3d4e5f';

const picker: OpenPicker = {
  kind: 'one',
  token: TOKEN,
  plugin: ID,
  title: 'A film',
  options: [{ id: '1080p', label: '1080p', size: 1_500_000_000, thumbnail: true }],
  canRemember: true,
  remembered: false,
};

const choice: RememberedChoice = { plugin: ID, rememberAs: 'quality', optionId: '1080p', label: '1080p' };

describe('mirrorPickers', () => {
  it('sends the slices of the open pickers and of the remembered answers whole whenever they change', () => {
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
    let open: OpenPicker[] = [];
    let remembered: RememberedChoice[] = [];
    let announce = (): void => undefined;

    mirrorPickers(mirror, {
      open: () => open,
      remembered: () => remembered,
      onChange(listener) {
        announce = listener;

        return () => undefined;
      },
    });
    open = [picker];
    announce();
    open = [];
    remembered = [choice];
    announce();

    expect(changes).toEqual([
      { slice: 'pickers', revision: 1, value: [picker] },
      { slice: 'remembered', revision: 2, value: [] },
      { slice: 'pickers', revision: 3, value: [] },
      { slice: 'remembered', revision: 4, value: [choice] },
    ]);
  });
});

/** The picker calls registered with a stand-in for `ipcMain` and for the picker. */
function setUp() {
  const handle = vi.fn();
  const service = { answer: vi.fn(), forget: vi.fn() };

  handlePickerCalls({ handle } as unknown as Pick<IpcMain, 'handle'>, () => true, service);

  const invoke = (channel: string, args?: unknown): unknown => {
    const call = handle.mock.calls.find(([registered]) => registered === channel);

    return call?.[1]({ senderFrame: null } as IpcMainInvokeEvent, args);
  };

  return { service, invoke };
}

describe('handlePickerCalls', () => {
  it("passes on the user's answer to a picker, of one option or of several, and the closing of one", () => {
    const { service, invoke } = setUp();

    invoke('pickers:answer', { token: TOKEN, answer: { id: '1080p', remember: true } });
    invoke('pickers:answer', { token: TOKEN, answer: { ids: ['1080p', 'audio'] } });
    invoke('pickers:answer', { token: TOKEN, answer: { ids: [] } });
    invoke('pickers:answer', { token: TOKEN, answer: null });

    expect(service.answer.mock.calls).toEqual([
      [TOKEN, { id: '1080p', remember: true }],
      [TOKEN, { ids: ['1080p', 'audio'] }],
      [TOKEN, { ids: [] }],
      [TOKEN, null],
    ]);
  });

  it('forgets an answer remembered for a plugin under a question', () => {
    const { service, invoke } = setUp();

    invoke('pickers:forget', { id: ID, rememberAs: 'quality' });

    expect(service.forget).toHaveBeenCalledWith(ID, 'quality');
  });

  it.each([
    ['an answer without whether to remember it', { token: TOKEN, answer: { id: '1080p' } }],
    [
      'an answer of several options with whether to remember it',
      { token: TOKEN, answer: { ids: ['1080p'], remember: false } },
    ],
    [
      'an answer of one option and of several at once',
      { token: TOKEN, answer: { id: '1080p', remember: false, ids: [] } },
    ],
    ['no answer at all', { token: TOKEN }],
    ['no token', { answer: null }],
  ])('refuses %s', (_case, args) => {
    const { service, invoke } = setUp();

    expect(() => invoke('pickers:answer', args)).toThrow(/^Refused pickers:answer: /);
    expect(service.answer).not.toHaveBeenCalled();
  });
});
