import { randomUUID } from 'node:crypto';
import { createHostError } from '@wissel/sdk';
import { signInPage, sitesAllow } from '@wissel/sdk/schemas';

import type { Plugins } from '../plugins';

/** A sign-in window open on the user's screen. */
export interface SignInWindow {
  /** Brings the window to the front, restoring it if it is minimized. */
  focus(): void;
  /** Closes the window. */
  close(): void;
  /** Resolves once the window is closed, by the user or by `close`. */
  closed: Promise<void>;
}

/** What a sign-in window opens: the page of a plugin, and the addresses the window may go to from it. */
export interface SignInPage {
  plugin: string;
  /** The plugin's name, which the window's title shows. */
  name: string;
  url: string;
  /** Whether the window may go to `url`, whether its page or a server's redirect takes it there. */
  allows(url: string): boolean;
}

/** Opens a window at a sign-in page. */
export type OpenSignInWindow = (page: SignInPage) => Promise<SignInWindow>;

/** A plugin's request that the user sign in, waiting in the row of its run. */
export interface SignInRequest {
  /** Names the request in the interface's answer; never repeats. */
  token: string;
  plugin: string;
  /** The sign-in page the plugin asks the user to sign in on. */
  page: string;
}

/** The run a request to sign in is made in: its plugin, and its signal, aborted once the run is cancelled or over. */
export interface SignInRun {
  plugin: string;
  signal: AbortSignal;
}

/** Signing plugins in to sites, in windows of their sessions, and out of them. */
export interface SignIn {
  /** The requests to sign in waiting now, in the order the plugins made them. */
  requests(): SignInRequest[];
  /** Calls `listener` after every change to the requests, until the returned function is called. */
  onChange(listener: () => void): () => void;
  /**
   * Opens the sign-in window of the plugin `plugin` at `page`, one of the sign-in pages it declares, or at the first of
   * them; brings the window to the front instead if it is open already, whatever page it shows. Refuses a plugin that
   * may not run, and a page it does not declare.
   */
  open(plugin: string, page?: string): Promise<void>;
  /**
   * Asks the user, for the plugin of `run`, to sign in on `page`, one of the sign-in pages the plugin declares, or on the
   * first of them (`ctx.ui.signIn`); refuses as `forbidden` a page the plugin does not declare, and a plugin that
   * declares none. The request waits until the plugin's sign-in window closes, whoever opened it, or until the user
   * declines it, and resolves then. Once the run's signal is aborted, it is rejected with the signal's reason, and a
   * window open stays open.
   */
  request(page: string | undefined, run: SignInRun): Promise<void>;
  /** Resolves the waiting request `token`, which the user declined; a request no longer waiting is let be. */
  skip(token: string): void;
  /** Closes the sign-in window of the plugin `plugin`, if it is open, then signs the plugin out of every site. */
  signOut(plugin: string): Promise<void>;
  /**
   * Whether the plugin `plugin` may be signed in to sites: its session holds a cookie, as it does once the user signed
   * in through it, and as it may once a site answered a request of the plugin's with one.
   */
  mayBeSignedIn(plugin: string): Promise<boolean>;
}

export interface SignInOptions {
  plugins: Pick<Plugins, 'list' | 'runnable' | 'onChange'>;
  openWindow: OpenSignInWindow;
  /** Deletes everything the session of the plugin `plugin` keeps. */
  signOut(plugin: string): Promise<void>;
  /** Draws the user's attention to a request to sign in that just came. */
  attention(): void;
  /** Whether the session of the plugin `plugin` holds any cookie. */
  holdsCookies(plugin: string): Promise<boolean>;
}

interface Entry extends SignInRequest {
  /** Resolves the request, and stops listening to the run's signal. */
  settle(): void;
}

/**
 * Keeps one sign-in window for each plugin at most, open until the user closes it, the plugin is signed out, or the
 * plugin may no longer run, and the plugins' requests to sign in, in the order they made them. A window goes only to
 * `https:` addresses on the sites the plugin may reach at the time.
 */
export function createSignIn({ plugins, openWindow, signOut, attention, holdsCookies }: SignInOptions): SignIn {
  const windows = new Map<string, Promise<SignInWindow>>();
  const entries: Entry[] = [];
  const listeners = new Set<() => void>();

  plugins.onChange(() => {
    for (const [plugin, window] of windows) {
      if (!plugins.runnable(plugin)) {
        void window.then(
          (open) => open.close(),
          () => undefined
        );
      }
    }
  });

  function notify(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  function remove(entry: Entry): void {
    const index = entries.indexOf(entry);

    if (index !== -1) {
      entries.splice(index, 1);
      notify();
    }
  }

  /**
   * Opens the sign-in window of the plugin `plugin` at `url`, and forgets it once it closes or fails to open; once it
   * closes, the plugin's requests to sign in resolve.
   */
  function openAt(plugin: string, url: string): Promise<SignInWindow> {
    const opening = openWindow({
      plugin,
      name: plugins.list().find(({ id }) => id === plugin)?.details?.name ?? plugin,
      url,
      allows: (address) => signInAllows(plugins.runnable(plugin)?.sites ?? [], address),
    });
    const forget = () => {
      if (windows.get(plugin) === opening) {
        windows.delete(plugin);
      }
    };

    windows.set(plugin, opening);
    opening
      .then((window) => window.closed)
      .then(() => {
        forget();

        for (const entry of entries.filter((waiting) => waiting.plugin === plugin)) {
          entry.settle();
        }
      }, forget);

    return opening;
  }

  return {
    requests: () => entries.map(({ token, plugin, page }) => ({ token, plugin, page })),
    onChange(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    async open(plugin, page) {
      const url = signInPage(plugins.runnable(plugin)?.signIn ?? [], page);

      if (url === undefined) {
        throw new Error(`The plugin ${plugin} may not run, or declares no such sign-in page`);
      }

      const open = windows.get(plugin);

      if (open) {
        (await open).focus();

        return;
      }

      await openAt(plugin, url);
    },
    request(page, { plugin, signal }) {
      const url = signInPage(plugins.runnable(plugin)?.signIn ?? [], page);

      if (url === undefined) {
        return Promise.reject(
          createHostError({
            code: 'forbidden',
            message:
              page === undefined
                ? 'ctx.ui.signIn was refused: the plugin declares no sign-in page'
                : `ctx.ui.signIn was refused: ${page} is not a sign-in page the plugin declares`,
          })
        );
      }

      if (signal.aborted) {
        return Promise.reject(signal.reason);
      }

      return new Promise((resolve, reject) => {
        const onAbort = () => {
          remove(entry);
          reject(signal.reason);
        };
        const entry: Entry = {
          token: randomUUID(),
          plugin,
          page: url,
          settle() {
            signal.removeEventListener('abort', onAbort);
            remove(entry);
            resolve();
          },
        };

        signal.addEventListener('abort', onAbort, { once: true });
        entries.push(entry);
        notify();
        attention();
      });
    },
    skip(token) {
      entries.find((entry) => entry.token === token)?.settle();
    },
    async signOut(plugin) {
      if (!plugins.list().some(({ id }) => id === plugin)) {
        throw new Error(`No plugin ${plugin} is installed`);
      }

      const window = await windows.get(plugin)?.catch(() => undefined);

      if (window) {
        window.close();
        await window.closed;
      }

      await signOut(plugin);
    },
    mayBeSignedIn: (plugin) => holdsCookies(plugin),
  };
}

/** Whether a sign-in window may go to `url`: an `https:` address on one of `sites`. */
export function signInAllows(sites: readonly string[], url: string): boolean {
  const parsed = URL.parse(url);

  return parsed !== null && parsed.protocol === 'https:' && sitesAllow(sites, parsed.hostname);
}
