import type { App, Event, HandlerDetails, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import { guardWebContents } from './web-contents';

/** An app guarded by `guardWebContents`, in which the test creates web contents. */
function guardedApp() {
  const on = vi.fn();

  guardWebContents({ on } as unknown as Pick<App, 'on'>);

  const [[name, created]] = on.mock.calls;

  expect(name).toBe('web-contents-created');

  return (contents: WebContents) => created({}, contents);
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
    /** Whether the listeners of `event` on the contents or its session prevent its default. */
    prevented(target: 'contents' | 'session', event: string): boolean {
      const listeners = target === 'contents' ? on : session.on;
      const preventDefault = vi.fn();

      for (const [name, listener] of listeners.mock.calls) {
        if (name === event) {
          listener({ preventDefault } as unknown as Event);
        }
      }

      return preventDefault.mock.calls.length > 0;
    },
  };
}

describe('guardWebContents', () => {
  it('denies every window that web contents open', () => {
    const create = guardedApp();
    const { contents, open } = webContents();

    create(contents);

    expect(open('https://example.com/')).toEqual({ action: 'deny' });
  });

  it('keeps web contents on their page', () => {
    const create = guardedApp();
    const { contents, prevented } = webContents();

    create(contents);

    expect(prevented('contents', 'will-navigate')).toBe(true);
  });

  it('cancels every download of their session, listening once to a session that several of them share', () => {
    const create = guardedApp();
    const session = { on: vi.fn() };
    const first = webContents(session);

    create(first.contents);
    create(webContents(session).contents);

    expect(first.prevented('session', 'will-download')).toBe(true);
    expect(session.on).toHaveBeenCalledTimes(1);
  });

  it('guards web contents in another session as well', () => {
    const create = guardedApp();
    const { contents, prevented } = webContents();

    create(webContents().contents);
    create(contents);

    expect(prevented('session', 'will-download')).toBe(true);
  });
});
