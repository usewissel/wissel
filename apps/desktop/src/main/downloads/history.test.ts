import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';

import { openDatabase } from '../storage';

import {
  downloadedKeys,
  endItems,
  hasItems,
  historyPage,
  insertItem,
  requeueItem,
  setThumbnail,
  stopUnfinished,
  storedItem,
} from './history';
import type { Ending, StoredItem } from './history';

const PLUGIN = 'example.archive';

const STREAM = { url: 'https://archive.org/film.mp4', headers: { Referer: 'https://archive.org/' } };

let database: DatabaseSync;

beforeEach(() => {
  database = openDatabase(':memory:');
});

/** Queues an item of the plugin, with `fields` over a film's, and gives its id. */
function queued(fields: Partial<Pick<StoredItem, 'plugin' | 'key' | 'title' | 'path' | 'queuedAt'>> = {}): number {
  return insertItem(database, {
    plugin: PLUGIN,
    streams: [STREAM],
    path: 'film.mp4',
    folder: '/Downloads/Wissel/example.archive',
    queuedAt: 1000,
    ...fields,
  });
}

const FINISHED: Ending = { kind: 'finished', savedPath: 'film (2).mp4', size: 4 };

describe('the history of downloads', () => {
  it('keeps a queued item, and reads it back as it was given', () => {
    const id = queued({ key: 'film', title: 'A film' });

    expect(storedItem(database, id)).toEqual({
      id,
      plugin: PLUGIN,
      key: 'film',
      title: 'A film',
      streams: [STREAM],
      path: 'film.mp4',
      folder: '/Downloads/Wissel/example.archive',
      state: { kind: 'queued' },
      queuedAt: 1000,
    });
    expect(storedItem(database, id + 1)).toBeUndefined();
  });

  it('never gives an id twice, that of the last item deleted included', () => {
    const first = queued();

    database.prepare('DELETE FROM downloads WHERE id = :id').run({ id: first });

    expect(queued()).toBe(first + 1);
  });

  it.each<Ending>([
    FINISHED,
    { kind: 'failed', failure: { kind: 'status', status: 404, message: 'https://archive.org/film.mp4 answered 404' } },
    { kind: 'failed', failure: { kind: 'file', message: 'ENOSPC: no space left on device', code: 'ENOSPC' } },
    { kind: 'cancelled' },
    { kind: 'stopped', reason: 'plugin' },
  ])('ends an item as %j, and reads the ending back', (ending) => {
    const id = queued();

    endItems(database, [id], ending, 2000);

    expect(storedItem(database, id)).toMatchObject({ state: ending, endedAt: 2000 });
  });

  it('ends only an item that is queued', () => {
    const id = queued();

    endItems(database, [id], FINISHED, 2000);
    endItems(database, [id], { kind: 'cancelled' }, 3000);

    expect(storedItem(database, id)).toMatchObject({ state: FINISHED, endedAt: 2000 });
  });

  it('ends several items at once, those of them that are queued', () => {
    const [first, over, last, other] = [queued(), queued(), queued(), queued()];
    const stopped = { kind: 'stopped', reason: 'plugin' } as const;

    endItems(database, [over], FINISHED, 2000);
    endItems(database, [first, over, last], stopped, 3000);

    expect(storedItem(database, first)).toMatchObject({ state: stopped, endedAt: 3000 });
    expect(storedItem(database, over)).toMatchObject({ state: FINISHED, endedAt: 2000 });
    expect(storedItem(database, last)).toMatchObject({ state: stopped, endedAt: 3000 });
    expect(storedItem(database, other)).toMatchObject({ state: { kind: 'queued' } });
  });

  it('queues again an item that did not finish, without how it ended, and no item that finished', () => {
    const failed = queued();
    const finished = queued();

    endItems(database, [failed], { kind: 'stopped', reason: 'quit' }, 2000);
    endItems(database, [finished], FINISHED, 2000);
    requeueItem(database, failed, 3000);
    requeueItem(database, finished, 3000);

    expect(storedItem(database, failed)).toEqual(
      expect.objectContaining({ state: { kind: 'queued' }, queuedAt: 3000 })
    );
    expect(storedItem(database, failed)).not.toHaveProperty('endedAt');
    expect(storedItem(database, finished)).toMatchObject({ state: FINISHED, queuedAt: 1000 });
  });

  it('stops every item not over yet as the app quit, and leaves those over', () => {
    const waiting = queued();
    const finished = queued();

    endItems(database, [finished], FINISHED, 2000);
    stopUnfinished(database, 5000);

    expect(storedItem(database, waiting)).toMatchObject({ state: { kind: 'stopped', reason: 'quit' }, endedAt: 5000 });
    expect(storedItem(database, finished)).toMatchObject({ state: FINISHED, endedAt: 2000 });
  });

  it('keeps the type of the thumbnail of an item', () => {
    const id = queued();

    setThumbnail(database, id, 'image/webp');

    expect(storedItem(database, id)).toMatchObject({ thumbnail: 'image/webp' });
  });

  it('tells whether it keeps any item at all', () => {
    expect(hasItems(database)).toBe(false);

    queued();

    expect(hasItems(database)).toBe(true);
  });

  it.each([
    ["state = 'finished', ended_at = 1", 'a finished item without the path it was saved at'],
    ["state = 'failed', ended_at = 1", 'a failed item without its failure'],
    ['ended_at = 1', 'a queued item that ended'],
    ["state = 'cancelled'", 'an item over that did not end'],
    ["state = 'cancelled', ended_at = 1, outcome = '{}'", 'a cancelled item with an outcome'],
  ])('refuses a row set to %s, %s', (set) => {
    const id = queued();

    expect(() => database.prepare(`UPDATE downloads SET ${set} WHERE id = :id`).run({ id })).toThrow(
      /CHECK constraint failed/
    );
  });

  describe('historyPage', () => {
    it('gives the items that are over in pages, the last to end first, and leaves the queue out', () => {
      const endings = [10, 30, 20, 30, 40].map((endedAt) => {
        const id = queued();

        endItems(database, [id], { kind: 'cancelled' }, endedAt);

        return id;
      });
      const [at10, at30, at20, laterAt30, at40] = endings;

      queued();

      const first = historyPage(database, null, 2);
      const second = historyPage(database, first.next, 2);
      const third = historyPage(database, second.next, 2);

      expect(first.items.map((item) => item.id)).toEqual([at40, laterAt30]);
      expect(first.next).toEqual({ endedAt: 30, id: laterAt30 });
      expect(second.items.map((item) => item.id)).toEqual([at30, at20]);
      expect(third.items.map((item) => item.id)).toEqual([at10]);
      expect(third.next).toBeNull();
    });

    it('tells no next page after a page that ends the history exactly', () => {
      endItems(database, [queued()], { kind: 'cancelled' }, 10);
      endItems(database, [queued()], { kind: 'cancelled' }, 20);

      expect(historyPage(database, null, 2).next).toBeNull();
    });
  });

  describe('downloadedKeys', () => {
    it("tells those of the keys that name a finished item of the plugin, in the keys' order", () => {
      endItems(database, [queued({ key: 'a' })], FINISHED, 2000);
      endItems(database, [queued({ key: 'a' })], FINISHED, 2000);
      endItems(database, [queued({ key: 'b' })], { kind: 'cancelled' }, 2000);
      queued({ key: 'c' });
      endItems(database, [queued({ plugin: 'example.gallery', key: 'd' })], FINISHED, 2000);

      expect(downloadedKeys(database, PLUGIN, ['d', 'c', 'a', 'b', 'x', 'a'])).toEqual(['a', 'a']);
      expect(downloadedKeys(database, PLUGIN, [])).toEqual([]);
    });
  });
});
