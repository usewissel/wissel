import { describe, expect, it, vi } from 'vitest';

import type { HistoryCursor, HistoryItem } from '../../../shared/ipc/downloads';

import { historyPages } from './history-pages';

/** An item of the history, cancelled, numbered `id`. */
function item(id: number): HistoryItem {
  return {
    id,
    plugin: 'example.archive',
    path: `${id}.mp4`,
    thumbnail: false,
    endedAt: id,
    ending: { kind: 'cancelled' },
  };
}

/** A history of the items numbered `count` down to 1, in pages of `size`, which `ask` gives as the main process does. */
function historyOf(count: number, size: number) {
  const all = Array.from({ length: count }, (_, index) => item(count - index));
  const ask = vi.fn((before: HistoryCursor | null) => {
    const start = before === null ? 0 : all.findIndex(({ id }) => id === before.id) + 1;
    const items = all.slice(start, start + size);
    const last = items.at(-1);

    return Promise.resolve({
      items,
      next: start + size < all.length && last ? { endedAt: last.endedAt, id: last.id } : null,
    });
  });

  return { all, ask };
}

describe('historyPages', () => {
  it('asks for the pages one after another, each after the last item of the one before', async () => {
    const { all, ask } = historyOf(7, 3);

    await expect(historyPages(ask, 2)).resolves.toEqual({ items: all.slice(0, 6), more: true });
    expect(ask.mock.calls).toEqual([[null], [{ endedAt: 5, id: 5 }]]);
  });

  it('stops at the end of the history, and tells that no page follows', async () => {
    const { all, ask } = historyOf(4, 3);

    await expect(historyPages(ask, 5)).resolves.toEqual({ items: all, more: false });
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('gives an empty history as no items and no more', async () => {
    const { ask } = historyOf(0, 3);

    await expect(historyPages(ask, 1)).resolves.toEqual({ items: [], more: false });
  });
});
