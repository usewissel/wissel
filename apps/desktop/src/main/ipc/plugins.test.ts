import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import type { StateChange } from '../../shared/ipc/contract';
import type { InstalledPlugin, Plugins, ReviewOutcome } from '../plugins';

import { createMirror } from './mirror';
import { handlePluginCalls, mirrorPlugins } from './plugins';
import type { PluginDialogs } from './plugins';

const app = { name: 'Wissel', version: '0.1.0' };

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

const outcome: ReviewOutcome = { kind: 'refused', refusal: { kind: 'invalid', problems: [] } };

/** A plugin held for review that replaces the installed one, handing it that plugin's sign-ins if `signIn`. */
function reviewReplacing(signIn: boolean): ReviewOutcome {
  return {
    kind: 'review',
    review: {
      token: 'b7e1c0de',
      id: 'example.archive',
      details: { name: 'Internet Archive', description: 'Saves what archive.org holds', version: '1.3.0' },
      source: { kind: 'archive', file: 'archive.wissel' },
      replaces: { version: '1.2.0', source: 'archive', older: false, signIn },
      permissions: { sites: [], localSites: [], signIn: [], tools: [] },
    },
  };
}

describe('mirrorPlugins', () => {
  it('sends the slice of the plugins whole whenever they change', () => {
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
    let installed: InstalledPlugin[] = [];
    let announce = (): void => undefined;

    mirrorPlugins(mirror, {
      list: () => installed,
      onChange(listener) {
        announce = listener;

        return () => undefined;
      },
    });
    installed = [plugin];
    announce();

    expect(changes).toEqual([{ slice: 'plugins', revision: 1, value: [plugin] }]);
    expect(mirror.snapshot().plugins).toEqual({ revision: 1, value: [plugin] });
  });
});

/**
 * The plugin calls registered with a stand-in for `ipcMain`, for the plugins and for the sign-in, the dialogs answering
 * `chosen`, the sessions of plugins holding cookies if `cookies`.
 */
function setUp(chosen: string | undefined, cookies = false) {
  const handle = vi.fn();
  const plugins = {
    reviewArchive: vi.fn(() => Promise.resolve(outcome)),
    reviewFolder: vi.fn(() => Promise.resolve(outcome)),
    reviewInstalled: vi.fn(() => Promise.resolve(outcome)),
    install: vi.fn(() => Promise.resolve()),
    dismiss: vi.fn(),
    setEnabled: vi.fn(() => Promise.resolve()),
    remove: vi.fn(() => Promise.resolve()),
  };
  const dialogs: PluginDialogs = {
    chooseArchive: () => Promise.resolve(chosen),
    chooseFolder: () => Promise.resolve(chosen),
  };
  const signIn = { mayBeSignedIn: vi.fn(() => Promise.resolve(cookies)) };

  handlePluginCalls(
    { handle } as unknown as Pick<IpcMain, 'handle'>,
    () => true,
    { plugins: plugins as unknown as Plugins, signIn },
    dialogs
  );

  const invoke = (channel: string, args?: unknown): unknown => {
    const call = handle.mock.calls.find(([registered]) => registered === channel);

    return call?.[1]({ senderFrame: null } as IpcMainInvokeEvent, args);
  };

  return { plugins, signIn, invoke };
}

describe('handlePluginCalls', () => {
  it.each([
    ['plugins:choose-archive', 'reviewArchive'],
    ['plugins:choose-folder', 'reviewFolder'],
  ] as const)('answers %s as cancelled when the user cancels the dialog, holding nothing', async (channel, review) => {
    const { plugins, invoke } = setUp(undefined);

    expect(await invoke(channel)).toEqual({ kind: 'cancelled' });
    expect(plugins[review]).not.toHaveBeenCalled();
  });

  it.each([
    ['plugins:choose-archive', 'reviewArchive', '/Users/someone/archive.wissel'],
    ['plugins:choose-folder', 'reviewFolder', '/Users/someone/plugin'],
  ] as const)('holds what %s chose for review', async (channel, review, chosen) => {
    const { plugins, invoke } = setUp(chosen);

    expect(await invoke(channel)).toBe(outcome);
    expect(plugins[review]).toHaveBeenCalledWith(chosen);
  });

  it.each([
    ['plugins:review', { id: 'example.archive' }, 'reviewInstalled', ['example.archive']],
    ['plugins:install', { token: 'b7e1c0de' }, 'install', ['b7e1c0de']],
    ['plugins:dismiss', { token: 'b7e1c0de' }, 'dismiss', ['b7e1c0de']],
    ['plugins:set-enabled', { id: 'example.archive', enabled: false }, 'setEnabled', ['example.archive', false]],
    ['plugins:remove', { id: 'example.archive' }, 'remove', ['example.archive']],
  ] as const)('passes %s with %j to the plugins', async (channel, args, method, passed) => {
    const { plugins, invoke } = setUp(undefined);

    await invoke(channel, args);

    expect(plugins[method]).toHaveBeenCalledWith(...passed);
  });

  it.each([
    ['plugins:choose-archive', 'reviewArchive', undefined],
    ['plugins:choose-folder', 'reviewFolder', undefined],
    ['plugins:review', 'reviewInstalled', { id: 'example.archive' }],
  ] as const)(
    'tells of a plugin %s holds that takes over sign-ins whether the installed one may be signed in',
    async (channel, review, args) => {
      const signedIn = setUp('/Users/someone/archive.wissel', true);
      const signedOut = setUp('/Users/someone/archive.wissel', false);

      signedIn.plugins[review].mockResolvedValue(reviewReplacing(true));
      signedOut.plugins[review].mockResolvedValue(reviewReplacing(true));

      expect(await signedIn.invoke(channel, args)).toMatchObject({ review: { signedIn: true } });
      expect(await signedOut.invoke(channel, args)).toMatchObject({ review: { signedIn: false } });
      expect(signedIn.signIn.mayBeSignedIn).toHaveBeenCalledWith('example.archive');
    }
  );

  it('asks nothing of the sign-ins of a plugin that a review does not take over', async () => {
    const { plugins, signIn, invoke } = setUp('/Users/someone/archive.wissel', true);

    plugins.reviewArchive.mockResolvedValue(reviewReplacing(false));

    expect(await invoke('plugins:choose-archive')).toMatchObject({ review: { signedIn: false } });
    expect(signIn.mayBeSignedIn).not.toHaveBeenCalled();
  });

  it('refuses an argument with a key that its call does not know', () => {
    const { plugins, invoke } = setUp(undefined);

    expect(() => invoke('plugins:remove', { id: 'example.archive', force: true })).toThrow(/^Refused plugins:remove: /);
    expect(plugins.remove).not.toHaveBeenCalled();
  });
});
