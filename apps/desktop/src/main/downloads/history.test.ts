import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';

import { openDatabase } from '../storage';

import {
  countHistory,
  countsToRetry,
  downloadedKeys,
  endItems,
  hasItems,
  historyPage,
  insertItem,
  itemsToRetry,
  keyStates,
  requeueItems,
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
function queued(
  fields: Partial<Pick<StoredItem, 'plugin' | 'key' | 'title' | 'path' | 'tags' | 'cover' | 'queuedAt'>> = {}
): number {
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

  it('keeps the tags and the cover an item was queued with, and reads them back as they were given', () => {
    const tags = { title: 'Ворон', track: { number: 3, total: 12 }, date: '1845-01-29' };
    const id = queued({ path: 'Track.mp3', tags, cover: 'https://archive.org/cover.jpg' });

    expect(storedItem(database, id)).toMatchObject({ tags, cover: 'https://archive.org/cover.jpg' });
    expect(storedItem(database, queued())).not.toHaveProperty('tags');
    expect(storedItem(database, queued())).not.toHaveProperty('cover');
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
    {
      kind: 'failed',
      failure: {
        kind: 'cover',
        reason: 'type',
        message: 'The cover https://archive.org/x.txt is not a JPEG or PNG image',
      },
    },
    { kind: 'cancelled' },
    { kind: 'stopped', reason: 'plugin' },
  ])('ends an item as %j, and reads the ending back', (ending) => {
    const id = queued();

    endItems(database, [id], ending, 2000);

    expect(storedItem(database, id)).toMatchObject({ state: ending, endedAt: 2000 });
  });

  it('keeps why the cover of an item that finished without it could not be had, and nothing of one that finished with it', () => {
    const coverFailure = {
      reason: 'status',
      status: 404,
      message: 'The cover https://archive.org/cover.jpg answered with the status 404',
    } as const;
    const [without, covered] = [queued({ path: 'Track.mp3' }), queued({ path: 'Track.mp3' })];

    endItems(database, [without], { kind: 'finished', savedPath: 'Track.mp3', size: 4, coverFailure }, 2000);
    endItems(database, [covered], { kind: 'finished', savedPath: 'Track (2).mp3', size: 4 }, 2000);

    expect(storedItem(database, without)?.state).toEqual({
      kind: 'finished',
      savedPath: 'Track.mp3',
      size: 4,
      coverFailure,
    });
    expect(storedItem(database, covered)?.state).toEqual({ kind: 'finished', savedPath: 'Track (2).mp3', size: 4 });
  });

  it('keeps why a cover could not be had only for an item that finished', () => {
    const id = queued();
    const coverFailure = JSON.stringify({ reason: 'network', message: 'net::ERR_FAILED' });

    expect(() =>
      database.prepare('UPDATE downloads SET cover_failure = :coverFailure WHERE id = :id').run({ id, coverFailure })
    ).toThrow(/CHECK constraint failed/);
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
    requeueItems(database, [failed, finished], 3000);

    expect(storedItem(database, failed)).toEqual(
      expect.objectContaining({ state: { kind: 'queued' }, queuedAt: 3000 })
    );
    expect(storedItem(database, failed)).not.toHaveProperty('endedAt');
    expect(storedItem(database, finished)).toMatchObject({ state: FINISHED, queuedAt: 1000 });
  });

  describe('the items to retry', () => {
    const failure: Ending = { kind: 'failed', failure: { kind: 'network', message: 'net::ERR_FAILED' } };
    const stopped: Ending = { kind: 'stopped', reason: 'quit' };

    it('counts the items of each plugin that failed or stopped, and not those cancelled, finished or queued', () => {
      endItems(database, [queued(), queued()], failure, 2000);
      endItems(database, [queued()], stopped, 2000);
      endItems(database, [queued()], { kind: 'cancelled' }, 2000);
      endItems(database, [queued()], FINISHED, 2000);
      queued();
      endItems(database, [queued({ plugin: 'example.gallery' })], stopped, 2000);

      expect(countsToRetry(database)).toEqual(
        new Map([
          [PLUGIN, 3],
          ['example.gallery', 1],
        ])
      );
    });

    it('gives the items of a plugin that failed or stopped, in the order they were first queued, at most so many', () => {
      const [first, cancelled, second, other, third] = [
        queued(),
        queued(),
        queued(),
        queued({ plugin: 'example.gallery' }),
        queued(),
      ];

      endItems(database, [third], stopped, 2000);
      endItems(database, [first, second, other], failure, 3000);
      endItems(database, [cancelled], { kind: 'cancelled' }, 3000);

      expect(itemsToRetry(database, PLUGIN, 10).map((item) => item.id)).toEqual([first, second, third]);
      expect(itemsToRetry(database, PLUGIN, 2)).toEqual([storedItem(database, first), storedItem(database, second)]);
      expect(itemsToRetry(database, 'example.gallery', 10).map((item) => item.id)).toEqual([other]);
    });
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

      expect(historyPage(database, 0, 2).map((item) => item.id)).toEqual([at40, laterAt30]);
      expect(historyPage(database, 2, 2).map((item) => item.id)).toEqual([at30, at20]);
      expect(historyPage(database, 4, 2).map((item) => item.id)).toEqual([at10]);
      expect(historyPage(database, 6, 2)).toEqual([]);
      expect(historyPage(database, 1, 3).map((item) => item.id)).toEqual([laterAt30, at30, at20]);
    });

    it('gives the items of a page whole', () => {
      const id = queued({ key: 'film', title: 'A film' });

      endItems(database, [id], FINISHED, 2000);

      expect(historyPage(database, 0, 1)).toEqual([storedItem(database, id)]);
    });
  });

  it('counts the items of the history, and not those of the queue', () => {
    expect(countHistory(database)).toBe(0);

    endItems(database, [queued()], FINISHED, 2000);
    endItems(database, [queued()], { kind: 'cancelled' }, 3000);
    queued();

    expect(countHistory(database)).toBe(2);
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

  describe('keyStates', () => {
    const failed: Ending = { kind: 'failed', failure: { kind: 'network', message: 'net::ERR_FAILED' } };

    it("tells of each key whether it is queued, whether it finished and how its last item ended, in the keys' order", () => {
      queued({ key: 'queued' });
      endItems(database, [queued({ key: 'finished' })], FINISHED, 2000);
      endItems(database, [queued({ key: 'failed' })], failed, 2000);
      endItems(database, [queued({ key: 'cancelled' })], { kind: 'cancelled' }, 2000);
      endItems(database, [queued({ key: 'stopped' })], { kind: 'stopped', reason: 'quit' }, 2000);
      endItems(database, [queued({ plugin: 'example.gallery', key: 'other' })], FINISHED, 2000);

      expect(
        keyStates(database, PLUGIN, [
          'stopped',
          'queued',
          'unknown',
          'finished',
          'other',
          'failed',
          'cancelled',
          'queued',
        ])
      ).toEqual([
        { key: 'stopped', queued: false, downloaded: false, ended: 'stopped' },
        { key: 'queued', queued: true, downloaded: false },
        { key: 'unknown', queued: false, downloaded: false },
        { key: 'finished', queued: false, downloaded: true, ended: 'finished' },
        { key: 'other', queued: false, downloaded: false },
        { key: 'failed', queued: false, downloaded: false, ended: 'failed' },
        { key: 'cancelled', queued: false, downloaded: false, ended: 'cancelled' },
        { key: 'queued', queued: true, downloaded: false },
      ]);
      expect(keyStates(database, PLUGIN, [])).toEqual([]);
    });

    it('tells a key downloaded once one of its items finished, and how the last to end ended, the later item among those ended at once', () => {
      endItems(database, [queued({ key: 'a' })], FINISHED, 2000);
      endItems(database, [queued({ key: 'a' })], failed, 3000);
      endItems(database, [queued({ key: 'b' })], { kind: 'cancelled' }, 3000);
      endItems(database, [queued({ key: 'b' })], { kind: 'stopped', reason: 'plugin' }, 3000);
      endItems(database, [queued({ key: 'b' })], failed, 2000);

      expect(keyStates(database, PLUGIN, ['a', 'b'])).toEqual([
        { key: 'a', queued: false, downloaded: true, ended: 'failed' },
        { key: 'b', queued: false, downloaded: false, ended: 'stopped' },
      ]);
    });

    it('tells a key queued again by a retry as queued, its item no longer ended, and one queued anew beside its history', () => {
      const retried = queued({ key: 'retried' });

      endItems(database, [retried], failed, 2000);
      requeueItems(database, [retried], 3000);
      endItems(database, [queued({ key: 'anew' })], FINISHED, 2000);
      queued({ key: 'anew' });

      expect(keyStates(database, PLUGIN, ['retried', 'anew'])).toEqual([
        { key: 'retried', queued: true, downloaded: false },
        { key: 'anew', queued: true, downloaded: true, ended: 'finished' },
      ]);
    });
  });
});
