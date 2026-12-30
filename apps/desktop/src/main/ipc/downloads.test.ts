import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StateChange } from '../../shared/ipc/contract';
import type { DownloadsPart, EmptiedQueue, HistoryItem, QueuedItem, Transfer } from '../downloads';

import {
  changeDownloadsPanel,
  handleDownloadCalls,
  handleDownloadsPanelCalls,
  mirrorDownloads,
  notifyWhenEmptied,
} from './downloads';
import { createMirror } from './mirror';

const app = { name: 'Wissel', version: '0.1.0' };

const FILE = '/Users/someone/Downloads/Wissel/example.archive/film.mp4';

const item: QueuedItem = {
  id: 1,
  plugin: 'example.archive',
  title: 'A film',
  path: 'film.mp4',
  thumbnail: true,
  downloading: true,
};

const transfer: Transfer = { id: 1, received: 6, total: 10 };

describe('mirrorDownloads', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** The slices of the downloads mirrored from a stand-in for the queue, and what the test changes in it. */
  function mirrored() {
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
    const state = { counts: { queue: 0, history: 0 }, retryable: 0, transfers: [] as Transfer[] };
    let announce: (part: DownloadsPart) => void = () => undefined;

    mirrorDownloads(mirror, {
      counts: () => state.counts,
      transfers: () => state.transfers,
      retryable: () => state.retryable,
      onChange(listener) {
        announce = listener;

        return () => undefined;
      },
    });

    return { changes, state, announce: (part: DownloadsPart) => announce(part) };
  }

  it('sends the slices that changed together 100 ms after the first change, as they are then', () => {
    const { changes, state, announce } = mirrored();

    state.counts = { queue: 1, history: 0 };
    announce('queue');
    state.transfers = [transfer];
    announce('transfers');
    vi.advanceTimersByTime(99);

    expect(changes).toEqual([]);

    state.counts = { queue: 0, history: 1 };
    announce('queue');
    announce('history');
    announce('transfers');
    vi.advanceTimersByTime(1);

    expect(changes).toEqual([
      { slice: 'queue', revision: 1, value: { count: 0, changes: 1 } },
      { slice: 'transfers', revision: 2, value: [transfer] },
      { slice: 'history', revision: 3, value: { count: 1, retryable: 0, changes: 1 } },
    ]);
  });

  it('sends nothing more until something changes again, then counts one change more of what changed', () => {
    const { changes, state, announce } = mirrored();

    announce('history');
    vi.advanceTimersByTime(100);
    vi.advanceTimersByTime(1000);
    state.counts = { queue: 0, history: 2 };
    announce('history');
    vi.advanceTimersByTime(100);

    expect(changes).toEqual([
      { slice: 'history', revision: 1, value: { count: 0, retryable: 0, changes: 1 } },
      { slice: 'history', revision: 2, value: { count: 2, retryable: 0, changes: 2 } },
    ]);
  });

  it('sends the history with how many of its items may be retried, counting no change when only that changed', () => {
    const { changes, state, announce } = mirrored();

    state.counts = { queue: 0, history: 3 };
    state.retryable = 2;
    announce('history');
    vi.advanceTimersByTime(100);
    state.retryable = 0;
    announce('retryable');
    vi.advanceTimersByTime(100);

    expect(changes).toEqual([
      { slice: 'history', revision: 1, value: { count: 3, retryable: 2, changes: 1 } },
      { slice: 'history', revision: 2, value: { count: 3, retryable: 0, changes: 1 } },
    ]);
  });

  it('sends a thousand changes of the queue in a row as one', () => {
    const { changes, state, announce } = mirrored();

    for (let count = 1; count <= 1000; count++) {
      state.counts = { queue: count, history: 0 };
      announce('queue');
    }

    vi.advanceTimersByTime(100);

    expect(changes).toEqual([{ slice: 'queue', revision: 1, value: { count: 1000, changes: 1 } }]);
  });
});

describe('the downloads panel', () => {
  /** The panel's slice in a mirror, and its call registered with a stand-in for `ipcMain`. */
  function panel() {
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
    const handle = vi.fn();

    handleDownloadsPanelCalls({ handle } as unknown as Pick<IpcMain, 'handle'>, () => true, mirror);

    const [[channel, call]] = handle.mock.calls;

    expect(channel).toBe('downloads:panel');

    return {
      mirror,
      changes,
      change: (args: unknown): unknown => call({ senderFrame: null } as IpcMainInvokeEvent, args),
    };
  }

  it('opens, closes and resizes the panel as the interface says, keeping what the call does not name', () => {
    const { changes, change } = panel();

    change({ open: true });
    change({ height: 420 });
    change({ open: false });

    expect(changes.map(({ slice, value }) => ({ slice, value }))).toEqual([
      { slice: 'downloadsPanel', value: { open: true, height: null } },
      { slice: 'downloadsPanel', value: { open: true, height: 420 } },
      { slice: 'downloadsPanel', value: { open: false, height: 420 } },
    ]);
  });

  it('opens the panel for the main process, at the height it has', () => {
    const { mirror, change } = panel();

    change({ height: 300 });
    changeDownloadsPanel(mirror, { open: true });

    expect(mirror.snapshot().downloadsPanel.value).toEqual({ open: true, height: 300 });
  });

  it.each([
    ['a height that is not whole', { height: 300.5 }],
    ['a height of nothing', { height: 0 }],
    ['an open that is not a boolean', { open: 'yes' }],
    ['a key of its own', { open: true, width: 10 }],
  ])('refuses %s', (_case, args) => {
    const { changes, change } = panel();

    expect(() => change(args)).toThrow(/^Refused downloads:panel: /);
    expect(changes).toEqual([]);
  });
});

describe('notifyWhenEmptied', () => {
  /**
   * The notification of an emptied queue, with the host window focused or not, and the queue emptying as the test says.
   */
  function notifying(focused: boolean) {
    let empty: (emptied: EmptiedQueue) => void = () => undefined;
    const notice = { focused: () => focused, show: vi.fn(), open: vi.fn() };

    notifyWhenEmptied(
      {
        onEmptied(listener) {
          empty = listener;

          return () => undefined;
        },
      },
      notice
    );

    return { notice, empty: (emptied: EmptiedQueue) => empty(emptied) };
  }

  it('tells how many items were saved and how many not, and brings the window to the front once clicked', () => {
    const { notice, empty } = notifying(false);

    empty({ finished: 1998, failed: 2 });
    empty({ finished: 3, failed: 0 });

    expect(notice.show.mock.calls.map(([title, body]) => [title, body])).toEqual([
      ['Downloads are over', 'Saved: 1,998. Not saved: 2.'],
      ['Downloads are over', 'Saved: 3.'],
    ]);

    notice.show.mock.calls[0][2]();

    expect(notice.open).toHaveBeenCalledOnce();
  });

  it('tells nothing while the window has the focus, or when no item was saved or failed', () => {
    const focused = notifying(true);
    const cancelled = notifying(false);

    focused.empty({ finished: 5, failed: 1 });
    cancelled.empty({ finished: 0, failed: 0 });

    expect(focused.notice.show).not.toHaveBeenCalled();
    expect(cancelled.notice.show).not.toHaveBeenCalled();
  });
});

/**
 * The download calls registered with a stand-in for `ipcMain` and for the queue, whose items are saved at `file`, or
 * have no saved file with `null`, which `reveal` finds when `found`.
 */
function setUp(file: string | null = FILE, found = true) {
  const handle = vi.fn();
  const queuePage: QueuedItem[] = [item];
  const historyPage: HistoryItem[] = [];
  const service = {
    queue: vi.fn(() => queuePage),
    history: vi.fn(() => historyPage),
    cancel: vi.fn(),
    cancelAll: vi.fn(),
    retry: vi.fn(() => 'unavailable' as const),
    retryAll: vi.fn(() => ({ queued: 5, left: 2 })),
    file: vi.fn(() => file ?? undefined),
  };
  const reveal = vi.fn(() => Promise.resolve(found));

  handleDownloadCalls({ handle } as unknown as Pick<IpcMain, 'handle'>, () => true, service, reveal);

  const invoke = (channel: string, args?: unknown): unknown => {
    const call = handle.mock.calls.find(([registered]) => registered === channel);

    return call?.[1]({ senderFrame: null } as IpcMainInvokeEvent, args);
  };

  return { service, reveal, invoke, queuePage, historyPage };
}

describe('handleDownloadCalls', () => {
  it('gives a page of 50 items of the queue or of the history by its number', () => {
    const { service, invoke, queuePage, historyPage } = setUp();

    expect(invoke('downloads:queue', { page: 0 })).toBe(queuePage);
    expect(invoke('downloads:history', { page: 0 })).toBe(historyPage);

    invoke('downloads:queue', { page: 3 });
    invoke('downloads:history', { page: 2 });

    expect(service.queue.mock.calls).toEqual([
      [0, 50],
      [150, 50],
    ]);
    expect(service.history.mock.calls).toEqual([
      [0, 50],
      [100, 50],
    ]);
  });

  it('cancels and retries an item by its number, and tells how the retry went', () => {
    const { service, invoke } = setUp();

    invoke('downloads:cancel', { id: 3 });

    expect(invoke('downloads:retry', { id: 4 })).toBe('unavailable');
    expect(service.cancel).toHaveBeenCalledWith(3);
    expect(service.retry).toHaveBeenCalledWith(4);
  });

  it('cancels every item, and retries every item, telling how many were queued and how many were left', () => {
    const { service, invoke } = setUp();

    invoke('downloads:cancel-all');

    expect(invoke('downloads:retry-all')).toEqual({ queued: 5, left: 2 });
    expect(service.cancelAll).toHaveBeenCalledOnce();
    expect(service.retryAll).toHaveBeenCalledOnce();
  });

  it('shows the saved file of a finished item, and tells when it is no longer there', async () => {
    const shown = setUp();

    await expect(shown.invoke('downloads:reveal', { id: 1 })).resolves.toBe('shown');
    expect(shown.service.file).toHaveBeenCalledWith(1);
    expect(shown.reveal).toHaveBeenCalledWith(FILE);
    await expect(setUp(FILE, false).invoke('downloads:reveal', { id: 1 })).resolves.toBe('missing');
  });

  it('refuses to show the file of an item that has none', async () => {
    const { reveal, invoke } = setUp(null);

    await expect(invoke('downloads:reveal', { id: 2 })).rejects.toThrow(
      'Refused downloads:reveal: the download item 2 has no saved file'
    );
    expect(reveal).not.toHaveBeenCalled();
  });

  it.each([
    ['downloads:cancel', 'an item numbered 0', { id: 0 }],
    ['downloads:cancel', 'a number that is not whole', { id: 1.5 }],
    ['downloads:retry', 'a number as text', { id: '4' }],
    ['downloads:reveal', 'a path beside the number', { id: 1, path: '/etc/passwd' }],
    ['downloads:history', 'no page', {}],
    ['downloads:queue', 'a page below the first', { page: -1 }],
    ['downloads:queue', 'a page that is not whole', { page: 0.5 }],
    ['downloads:history', 'a page of its own size', { page: 0, limit: 1000 }],
    ['downloads:retry-all', 'an argument', { plugin: 'example.archive' }],
    ['downloads:cancel-all', 'an argument', { id: 1 }],
  ])('refuses %s with %s', (channel, _case, args) => {
    const { service, reveal, invoke } = setUp();

    expect(() => invoke(channel, args)).toThrow(new RegExp(`^Refused ${channel}: `));
    expect(
      [
        service.queue,
        service.history,
        service.cancel,
        service.cancelAll,
        service.retry,
        service.retryAll,
        service.file,
        reveal,
      ].flatMap(({ mock }) => mock.calls)
    ).toEqual([]);
  });
});
