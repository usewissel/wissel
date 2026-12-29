import { describe, expect, it } from 'vitest';

import type { InstalledPlugin, RunnablePlugin } from '../plugins';

import { createSignIn, signInAllows } from './signin';
import type { SignInPage } from './signin';

const ARCHIVE = 'example.archive';

const LOGIN = 'https://archive.org/account/login';

const OTHER_LOGIN = 'https://login.archive.org/';

/** A window the test opened, which it closes as the user would. */
interface TestWindow {
  page: SignInPage;
  focused: number;
  /** Whether the host closed the window. */
  closedByHost: boolean;
  /** Closes the window, as the user would. */
  close(): void;
}

/**
 * The sign-in over an installed plugin `example.archive` that may run, with the sign-in pages `LOGIN` and `OTHER_LOGIN`,
 * whose windows, sign-outs and changes of plugins the test plays.
 */
function setUp() {
  const listeners = new Set<() => void>();
  const windows: TestWindow[] = [];
  const events: string[] = [];
  const state = { runnable: true, installed: true, failOpen: false };

  const signIn = createSignIn({
    plugins: {
      list: () =>
        state.installed ? [{ id: ARCHIVE, details: { name: 'Internet Archive' } } as unknown as InstalledPlugin] : [],
      runnable: (id) =>
        id === ARCHIVE && state.runnable
          ? ({ id, sites: ['archive.org', '*.archive.org'], signIn: [LOGIN, OTHER_LOGIN] } as unknown as RunnablePlugin)
          : undefined,
      onChange(listener) {
        listeners.add(listener);

        return () => {
          listeners.delete(listener);
        };
      },
    },
    openWindow(page) {
      if (state.failOpen) {
        return Promise.reject(new Error('The session could not be loaded'));
      }

      let resolveClosed: (() => void) | undefined;
      const closed = new Promise<void>((resolve) => {
        resolveClosed = resolve;
      });
      const window: TestWindow = {
        page,
        focused: 0,
        closedByHost: false,
        close() {
          events.push('closed');
          resolveClosed?.();
        },
      };

      windows.push(window);

      return Promise.resolve({
        focus: () => {
          window.focused += 1;
        },
        close: () => {
          window.closedByHost = true;
          window.close();
        },
        closed,
      });
    },
    signOut(plugin) {
      events.push(`signed out ${plugin}`);

      return Promise.resolve();
    },
  });

  return { signIn, windows, events, state, changePlugins: () => listeners.forEach((listener) => listener()) };
}

/** Lets the promises the sign-in chained settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createSignIn', () => {
  it("opens a plugin's window at its first sign-in page, or at the one asked for, titled with its name", async () => {
    const first = setUp();
    const second = setUp();

    await first.signIn.open(ARCHIVE);
    await second.signIn.open(ARCHIVE, 'https://LOGIN.archive.org');

    expect(first.windows.map(({ page }) => [page.plugin, page.name, page.url])).toEqual([
      [ARCHIVE, 'Internet Archive', LOGIN],
    ]);
    expect(second.windows.map(({ page }) => page.url)).toEqual([OTHER_LOGIN]);
  });

  it('lets the window go only to https addresses on the sites the plugin may reach at the time', async () => {
    const { signIn, windows, state } = setUp();

    await signIn.open(ARCHIVE);

    const [{ page }] = windows;

    expect(page.allows('https://archive.org/account/index.php')).toBe(true);
    expect(page.allows('https://ia800.us.archive.org/')).toBe(true);
    expect(page.allows('http://archive.org/account/login')).toBe(false);
    expect(page.allows('https://accounts.google.com/')).toBe(false);

    state.runnable = false;

    expect(page.allows('https://archive.org/account/index.php')).toBe(false);
  });

  it('brings the open window to the front instead of opening another, whatever page is asked for', async () => {
    const { signIn, windows } = setUp();

    await signIn.open(ARCHIVE);
    await signIn.open(ARCHIVE, OTHER_LOGIN);

    expect(windows).toHaveLength(1);
    expect(windows[0].focused).toBe(1);

    windows[0].close();
    await settle();
    await signIn.open(ARCHIVE, OTHER_LOGIN);

    expect(windows.map(({ page }) => page.url)).toEqual([LOGIN, OTHER_LOGIN]);
  });

  it('refuses a plugin that may not run, and a page the plugin does not declare', async () => {
    const { signIn, windows, state } = setUp();

    await expect(signIn.open(ARCHIVE, 'https://archive.org/')).rejects.toThrow(/no such sign-in page/);
    await expect(signIn.open('example.other')).rejects.toThrow(/may not run/);

    state.runnable = false;

    await expect(signIn.open(ARCHIVE)).rejects.toThrow(/may not run/);
    expect(windows).toEqual([]);
  });

  it('opens a window again once one failed to open', async () => {
    const { signIn, windows, state } = setUp();

    state.failOpen = true;

    await expect(signIn.open(ARCHIVE)).rejects.toThrow('The session could not be loaded');

    state.failOpen = false;
    await settle();
    await signIn.open(ARCHIVE);

    expect(windows).toHaveLength(1);
  });

  it('closes the open window before it signs the plugin out', async () => {
    const { signIn, windows, events } = setUp();

    await signIn.open(ARCHIVE);
    await signIn.signOut(ARCHIVE);

    expect(windows[0].closedByHost).toBe(true);
    expect(events).toEqual(['closed', `signed out ${ARCHIVE}`]);
  });

  it('signs a plugin out with no window open, whether it may run or not, but not one that is not installed', async () => {
    const { signIn, events, state } = setUp();

    state.runnable = false;
    await signIn.signOut(ARCHIVE);

    state.installed = false;

    await expect(signIn.signOut(ARCHIVE)).rejects.toThrow(`No plugin ${ARCHIVE} is installed`);
    expect(events).toEqual([`signed out ${ARCHIVE}`]);
  });

  it('closes the window once the plugin may no longer run, and leaves it open while it may', async () => {
    const { signIn, windows, state, changePlugins } = setUp();

    await signIn.open(ARCHIVE);
    changePlugins();
    await settle();

    expect(windows[0].closedByHost).toBe(false);

    state.runnable = false;
    changePlugins();
    await settle();

    expect(windows[0].closedByHost).toBe(true);
  });
});

describe('signInAllows', () => {
  it.each([
    ['https://archive.org/account/login', true],
    ['https://ia800.us.archive.org/x', true],
    ['http://archive.org/account/login', false],
    ['wss://archive.org/', false],
    ['https://example.com/', false],
    ['not a url', false],
  ])('tells whether a sign-in window may go to %s', (url, allowed) => {
    expect(signInAllows(['archive.org', '*.archive.org'], url)).toBe(allowed);
  });
});
