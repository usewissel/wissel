import { sitesAllow } from '@wissel/sdk/schemas';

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

/** Signing plugins in to sites, in windows of their sessions, and out of them. */
export interface SignIn {
  /**
   * Opens the sign-in window of the plugin `plugin` at `page`, one of the sign-in pages it declares, or at the first of
   * them; brings the window to the front instead if it is open already, whatever page it shows. Refuses a plugin that
   * may not run, and a page it does not declare.
   */
  open(plugin: string, page?: string): Promise<void>;
  /** Closes the sign-in window of the plugin `plugin`, if it is open, then signs the plugin out of every site. */
  signOut(plugin: string): Promise<void>;
}

export interface SignInOptions {
  plugins: Pick<Plugins, 'list' | 'runnable' | 'onChange'>;
  openWindow: OpenSignInWindow;
  /** Deletes everything the session of the plugin `plugin` keeps. */
  signOut(plugin: string): Promise<void>;
}

/**
 * Keeps one sign-in window for each plugin at most, open until the user closes it, the plugin is signed out, or the
 * plugin may no longer run. A window goes only to `https:` addresses on the sites the plugin may reach at the time.
 */
export function createSignIn({ plugins, openWindow, signOut }: SignInOptions): SignIn {
  const windows = new Map<string, Promise<SignInWindow>>();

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

  /** Opens the sign-in window of the plugin `plugin` at `url`, and forgets it once it closes or fails to open. */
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
    opening.then((window) => window.closed).then(forget, forget);

    return opening;
  }

  return {
    async open(plugin, page) {
      const pages = plugins.runnable(plugin)?.signIn ?? [];
      const url = page === undefined ? pages[0] : pages.find((candidate) => samePage(candidate, page));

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
  };
}

/** Whether a sign-in window may go to `url`: an `https:` address on one of `sites`. */
export function signInAllows(sites: readonly string[], url: string): boolean {
  const parsed = URL.parse(url);

  return parsed !== null && parsed.protocol === 'https:' && sitesAllow(sites, parsed.hostname);
}

/** Whether `a` and `b` are one address, once each is written as `URL` writes it. */
function samePage(a: string, b: string): boolean {
  const parsed = URL.parse(b);

  return parsed !== null && URL.parse(a)?.href === parsed.href;
}
