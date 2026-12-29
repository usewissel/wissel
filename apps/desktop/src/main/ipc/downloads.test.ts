import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import type { StateChange } from '../../shared/ipc/contract';
import type { DownloadsPart, HistoryPage, QueuedItem, Transfer } from '../downloads';

import { handleDownloadCalls, mirrorDownloads } from './downloads';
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
  it('sends the queue and the progress whole whenever they change, and counts the changes to the history', () => {
    const changes: StateChange[] = [];
    const mirror = createMirror(
      {
        app,
        plugins: [],
        runs: [],
        pickers: [],
        remembered: [],
        signIns: [],
        downloads: [],
        transfers: [],
        history: 0,
      },
      (change) => changes.push(change)
    );
    let queue: QueuedItem[] = [];
    let transfers: Transfer[] = [];
    let announce: (part: DownloadsPart) => void = () => undefined;

    mirrorDownloads(mirror, {
      queue: () => queue,
      transfers: () => transfers,
      onChange(listener) {
        announce = listener;

        return () => undefined;
      },
    });
    queue = [item];
    announce('queue');
    transfers = [transfer];
    announce('transfers');
    announce('history');
    announce('history');

    expect(changes).toEqual([
      { slice: 'downloads', revision: 1, value: [item] },
      { slice: 'transfers', revision: 2, value: [transfer] },
      { slice: 'history', revision: 3, value: 1 },
      { slice: 'history', revision: 4, value: 2 },
    ]);
  });
});

/**
 * The download calls registered with a stand-in for `ipcMain` and for the queue, whose items are saved at `file`, or
 * have no saved file with `null`, which `reveal` finds when `found`.
 */
function setUp(file: string | null = FILE, found = true) {
  const handle = vi.fn();
  const page: HistoryPage = { items: [], next: null };
  const service = {
    history: vi.fn(() => page),
    cancel: vi.fn(),
    retry: vi.fn(() => 'unavailable' as const),
    file: vi.fn(() => file ?? undefined),
  };
  const reveal = vi.fn(() => Promise.resolve(found));

  handleDownloadCalls({ handle } as unknown as Pick<IpcMain, 'handle'>, () => true, service, reveal);

  const invoke = (channel: string, args?: unknown): unknown => {
    const call = handle.mock.calls.find(([registered]) => registered === channel);

    return call?.[1]({ senderFrame: null } as IpcMainInvokeEvent, args);
  };

  return { service, reveal, invoke, page };
}

describe('handleDownloadCalls', () => {
  it('gives a page of 50 items of the history, from its start or after a cursor', () => {
    const { service, invoke, page } = setUp();

    expect(invoke('downloads:history', { before: null })).toBe(page);

    invoke('downloads:history', { before: { endedAt: 1000, id: 7 } });

    expect(service.history.mock.calls).toEqual([
      [null, 50],
      [{ endedAt: 1000, id: 7 }, 50],
    ]);
  });

  it('cancels and retries an item by its number, and tells how the retry went', () => {
    const { service, invoke } = setUp();

    invoke('downloads:cancel', { id: 3 });

    expect(invoke('downloads:retry', { id: 4 })).toBe('unavailable');
    expect(service.cancel).toHaveBeenCalledWith(3);
    expect(service.retry).toHaveBeenCalledWith(4);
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
    ['downloads:history', 'no cursor', {}],
    ['downloads:history', 'a cursor without the item', { before: { endedAt: 1000 } }],
    ['downloads:history', 'a page of its own size', { before: null, limit: 1000 }],
  ])('refuses %s with %s', (channel, _case, args) => {
    const { service, reveal, invoke } = setUp();

    expect(() => invoke(channel, args)).toThrow(new RegExp(`^Refused ${channel}: `));
    expect(
      [service.history, service.cancel, service.retry, service.file, reveal].flatMap(({ mock }) => mock.calls)
    ).toEqual([]);
  });
});
