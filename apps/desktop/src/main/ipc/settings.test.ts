import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import type { SettingsField } from '../settings';

import { handleSettingsCalls } from './settings';

const ID = 'example.archive';

const fields: SettingsField[] = [
  { key: 'quality', label: 'Quality', type: 'choice', value: 'best', options: [{ value: 'best', label: 'Best' }] },
  { key: 'limit', label: 'Files at most', type: 'number', value: 5, min: 1, max: 30, integer: true },
];

/** The settings calls registered with a stand-in for `ipcMain` and for the settings, which draw `form`. */
function setUp(form: SettingsField[] | undefined) {
  const handle = vi.fn();
  const service = { form: vi.fn(() => form), set: vi.fn(() => 'saved' as const), reset: vi.fn() };

  handleSettingsCalls({ handle } as unknown as Pick<IpcMain, 'handle'>, () => true, service);

  const invoke = (channel: string, args?: unknown): unknown => {
    const call = handle.mock.calls.find(([registered]) => registered === channel);

    return call?.[1]({ senderFrame: null } as IpcMainInvokeEvent, args);
  };

  return { service, invoke };
}

describe('handleSettingsCalls', () => {
  it("gives the form of a plugin's settings, and null for a plugin that has none to draw", () => {
    expect(setUp(fields).invoke('settings:form', { id: ID })).toEqual(fields);
    expect(setUp(undefined).invoke('settings:form', { id: ID })).toBeNull();
  });

  it('saves the value of a setting, answering with what came of it', () => {
    const { service, invoke } = setUp(fields);

    expect(invoke('settings:set', { id: ID, key: 'limit', value: 12 })).toBe('saved');

    invoke('settings:set', { id: ID, key: 'quality', value: 'best' });
    invoke('settings:set', { id: ID, key: 'metadata', value: false });

    expect(service.set.mock.calls).toEqual([
      [ID, 'limit', 12],
      [ID, 'quality', 'best'],
      [ID, 'metadata', false],
    ]);
  });

  it("resets a plugin's settings", () => {
    const { service, invoke } = setUp(fields);

    invoke('settings:reset', { id: ID });

    expect(service.reset).toHaveBeenCalledWith(ID);
  });

  it.each([
    ['a value that no setting can hold', { id: ID, key: 'limit', value: null }],
    ['a list of values', { id: ID, key: 'quality', value: ['best'] }],
    ['a number that is not finite', { id: ID, key: 'limit', value: Infinity }],
    ['no key', { id: ID, value: 1 }],
    ['a field it does not know', { id: ID, key: 'limit', value: 1, plugin: ID }],
  ])('refuses %s', (_case, args) => {
    const { service, invoke } = setUp(fields);

    expect(() => invoke('settings:set', args)).toThrow(/^Refused settings:set: /);
    expect(service.set).not.toHaveBeenCalled();
  });
});
