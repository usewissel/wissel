import type { App, Event, HandlerDetails, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import { guardWebContents } from './web-contents';

/** An app guarded by `guardWebContents`, in which the test creates web contents, and the guard. */
function guardedApp() {
  const on = vi.fn();
  const guard = guardWebContents({ on } as unknown as Pick<App, 'on'>);

  const [[name, created]] = on.mock.calls;

  expect(name).toBe('web-contents-created');

  return { guard, create: (contents: WebContents) => created({}, contents) };
}

/** What an event of navigation tells: where it goes, and whether in the main frame. */
interface Navigation {
  url?: string;
  isMainFrame?: boolean;
}

/** Web contents in `session`, with what the guard sets on it, and the session's listeners. */
function webContents(session = { on: vi.fn() }) {
  const setWindowOpenHandler = vi.fn();
  const on = vi.fn();
  const contents = { session, setWindowOpenHandler, on } as unknown as WebContents;

  return {
    contents,
    session,
    /** What the window open handler answers for `url`. */
    open: (url: string) => setWindowOpenHandler.mock.calls[0][0]({ url } as HandlerDetails),
    /** Whether the listeners of `event` on the contents or its session prevent its default for `navigation`. */
    prevented(target: 'contents' | 'session', event: string, navigation: Navigation = {}): boolean {
      const listeners = target === 'contents' ? on : session.on;
      const preventDefault = vi.fn();

      for (const [name, listener] of listeners.mock.calls) {
        if (name === event) {
          listener({ preventDefault, ...navigation } as unknown as Event);
        }
      }

      return preventDefault.mock.calls.length > 0;
    },
  };
}

/** The rule of a sign-in window: `https:` on archive.org. */
const signInRule = (url: string) => url.startsWith('https://archive.org/');

describe('guardWebContents', () => {
  it('denies every window that web contents open', () => {
    const { create } = guardedApp();
    const { contents, open } = webContents();

    create(contents);

    expect(open('https://example.com/')).toEqual({ action: 'deny' });
  });

  it('keeps web contents on their page', () => {
    const { create } = guardedApp();
    const { contents, prevented } = webContents();

    create(contents);

    expect(prevented('contents', 'will-navigate', { url: 'https://archive.org/', isMainFrame: true })).toBe(true);
    expect(prevented('contents', 'will-redirect', { url: 'https://archive.org/', isMainFrame: true })).toBe(false);
  });

  it('lets web contents navigate where their exception allows, and nowhere else', () => {
    const { guard, create } = guardedApp();
    const signIn = webContents();
    const other = webContents();

    create(signIn.contents);
    create(other.contents);
    guard.allowNavigation(signIn.contents, signInRule);

    expect(
      signIn.prevented('contents', 'will-navigate', { url: 'https://archive.org/account/', isMainFrame: true })
    ).toBe(false);
    expect(signIn.prevented('contents', 'will-navigate', { url: 'http://archive.org/', isMainFrame: true })).toBe(true);
    expect(signIn.prevented('contents', 'will-navigate', { url: 'https://example.com/', isMainFrame: true })).toBe(
      true
    );
    expect(other.prevented('contents', 'will-navigate', { url: 'https://archive.org/', isMainFrame: true })).toBe(true);
  });

  it("holds a server's redirect in the main frame to the exception, as a navigation of the page", () => {
    const { guard, create } = guardedApp();
    const { contents, prevented } = webContents();

    create(contents);
    guard.allowNavigation(contents, signInRule);

    expect(prevented('contents', 'will-redirect', { url: 'https://archive.org/account/', isMainFrame: true })).toBe(
      false
    );
    expect(prevented('contents', 'will-redirect', { url: 'http://archive.org/account/', isMainFrame: true })).toBe(
      true
    );
    expect(prevented('contents', 'will-redirect', { url: 'https://example.com/', isMainFrame: true })).toBe(true);
    expect(prevented('contents', 'will-redirect', { url: 'http://archive.org/frame', isMainFrame: false })).toBe(false);
  });

  it('cancels every download of their session, listening once to a session that several of them share', () => {
    const { create } = guardedApp();
    const session = { on: vi.fn() };
    const first = webContents(session);

    create(first.contents);
    create(webContents(session).contents);

    expect(first.prevented('session', 'will-download')).toBe(true);
    expect(session.on).toHaveBeenCalledTimes(1);
  });

  it('guards web contents in another session as well', () => {
    const { create } = guardedApp();
    const { contents, prevented } = webContents();

    create(webContents().contents);
    create(contents);

    expect(prevented('session', 'will-download')).toBe(true);
  });
});
