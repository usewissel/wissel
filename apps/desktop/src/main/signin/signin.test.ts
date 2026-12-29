import { describe, expect, it } from 'vitest';

import type { InstalledPlugin, RunnablePlugin } from '../plugins';

import { createSignIn, signInAllows } from './signin';
import type { SignInPage } from './signin';

const ARCHIVE = 'example.archive';

const LOGIN = 'https://archive.org/account/login';

const OTHER_LOGIN = 'https://login.archive.org/';

/** Lets the promises the sign-in chained settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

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
  const state = { runnable: true, installed: true, failOpen: false, cookies: false };
  let attentions = 0;
  let changes = 0;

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
    attention() {
      attentions += 1;
    },
    holdsCookies: (plugin) => Promise.resolve(plugin === ARCHIVE && state.cookies),
  });

  signIn.onChange(() => {
    changes += 1;
  });

  return {
    signIn,
    windows,
    events,
    state,
    attentions: () => attentions,
    changes: () => changes,
    changePlugins: () => listeners.forEach((listener) => listener()),
  };
}

/** A run of the plugin `example.archive`, which the test cancels with `cancel`. */
function run() {
  const controller = new AbortController();

  return {
    run: { plugin: ARCHIVE, signal: controller.signal },
    cancel: () => controller.abort(new DOMException('The run was cancelled', 'AbortError')),
  };
}

/** Whether `promise` has settled, once the promises before it have had their turn. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;

  promise.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    }
  );
  await settle();

  return done;
}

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

  it('tells that a plugin may be signed in while its session holds a cookie', async () => {
    const { signIn, state } = setUp();

    expect(await signIn.mayBeSignedIn(ARCHIVE)).toBe(false);

    state.cookies = true;

    expect(await signIn.mayBeSignedIn(ARCHIVE)).toBe(true);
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

describe('the requests of a plugin to sign in', () => {
  it('waits on the first sign-in page or the one asked for, telling of each and drawing attention', () => {
    const { signIn, attentions, changes } = setUp();

    void signIn.request(undefined, run().run);
    void signIn.request('https://LOGIN.archive.org', run().run);

    expect(signIn.requests()).toEqual([
      { token: expect.any(String), plugin: ARCHIVE, page: LOGIN },
      { token: expect.any(String), plugin: ARCHIVE, page: OTHER_LOGIN },
    ]);
    expect(attentions()).toBe(2);
    expect(changes()).toBe(2);
  });

  it('refuses as forbidden a page the plugin does not declare, and every page while it declares none', async () => {
    const { signIn, state } = setUp();

    await expect(signIn.request('https://archive.org/account/signup', run().run)).rejects.toMatchObject({
      name: 'HostError',
      code: 'forbidden',
      message:
        'ctx.ui.signIn was refused: https://archive.org/account/signup is not a sign-in page the plugin declares',
    });

    state.runnable = false;

    await expect(signIn.request(undefined, run().run)).rejects.toMatchObject({
      code: 'forbidden',
      message: 'ctx.ui.signIn was refused: the plugin declares no sign-in page',
    });
    expect(signIn.requests()).toEqual([]);
  });

  it('resolves once the window the request opens is closed', async () => {
    const { signIn, windows } = setUp();
    const request = signIn.request(undefined, run().run);
    const [{ page }] = signIn.requests();

    await signIn.open(ARCHIVE, page);

    expect(await settled(request)).toBe(false);

    windows[0].close();

    expect(await settled(request)).toBe(true);
    expect(signIn.requests()).toEqual([]);
  });

  it('resolves once a window the card opened is closed, whether it was opened before the request or after', async () => {
    const { signIn, windows } = setUp();

    await signIn.open(ARCHIVE);

    const before = signIn.request(undefined, run().run);

    windows[0].close();

    expect(await settled(before)).toBe(true);

    const after = signIn.request(undefined, run().run);

    await signIn.open(ARCHIVE, OTHER_LOGIN);
    windows[1].close();

    expect(await settled(after)).toBe(true);
  });

  it('is not resolved by a window that failed to open', async () => {
    const { signIn, state } = setUp();
    const request = signIn.request(undefined, run().run);

    state.failOpen = true;

    await expect(signIn.open(ARCHIVE)).rejects.toThrow();
    expect(await settled(request)).toBe(false);
  });

  it('resolves once the user declines it, and lets be a request no longer waiting', async () => {
    const { signIn } = setUp();
    const request = signIn.request(undefined, run().run);
    const [{ token }] = signIn.requests();

    signIn.skip(token);
    signIn.skip(token);

    await expect(request).resolves.toBeUndefined();
    expect(signIn.requests()).toEqual([]);
  });

  it("is rejected with the reason once the run's signal is aborted, leaving the window open", async () => {
    const { signIn, windows } = setUp();
    const { run: cancelled, cancel } = run();
    const request = signIn.request(undefined, cancelled);

    await signIn.open(ARCHIVE);
    cancel();

    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(signIn.requests()).toEqual([]);
    expect(windows[0].closedByHost).toBe(false);

    const { run: over, cancel: end } = run();

    end();

    await expect(signIn.request(undefined, over)).rejects.toMatchObject({ name: 'AbortError' });
    expect(signIn.requests()).toEqual([]);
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
