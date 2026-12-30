import type { DatabaseSync } from 'node:sqlite';
import type { DownloadTags, KeyState, Stream } from '@wissel/sdk';

import type { PlaylistProblem } from './playlist';

/** The types of the thumbnails kept for download items: those of the images the host shows. */
export type ThumbnailType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/**
 * Why the cover of a download item could not be had: its request was refused as outside the plugin's sites
 * (`forbidden`) or failed on the way (`network`); the site answered with a status other than a success (`status`); its
 * body or a side is larger than the host takes (`too-large`); or it is no JPEG or PNG image (`type`).
 */
export type CoverProblem = 'forbidden' | 'network' | 'status' | 'too-large' | 'type';

/** Why the cover of a download item could not be had, with the status the site answered with, if that is why. */
export interface CoverFailure {
  reason: CoverProblem;
  status?: number;
  message: string;
}

/**
 * Why a download item failed, and what happened, as the host tells it: its request was refused as outside the plugin's
 * sites (`forbidden`) or failed on the way (`network`); the site answered with a status the download does not take
 * (`status`); the file could not be written or saved (`file`), with the system's code for why, if it gave one; the
 * playlist of an HLS stream is not one the host downloads (`playlist`), and why; or its streams could not be put
 * together (`ffmpeg`), as ffmpeg was not there to run or failed. The history may also hold items that failed as their
 * cover could not be had (`cover`), and why, which the host does not end an item with: it saves such an item without
 * its cover.
 */
export type Failure =
  | { kind: 'forbidden' | 'network'; message: string }
  | { kind: 'status'; status: number; message: string }
  | { kind: 'file'; message: string; code?: string }
  | { kind: 'playlist'; reason: PlaylistProblem; message: string }
  | ({ kind: 'cover' } & CoverFailure)
  | { kind: 'ffmpeg'; reason: 'missing' | 'failed'; message: string };

/** Why a download item stopped: its plugin could no longer run, or the app quit while it was not over. */
export type StopReason = 'plugin' | 'quit';

/**
 * Where a download item stands as the database keeps it: queued until it is over, then how it ended; one that finished
 * without the cover it named tells why it could not be had.
 */
export type ItemState =
  | { kind: 'queued' }
  | { kind: 'finished'; savedPath: string; size: number; coverFailure?: CoverFailure }
  | { kind: 'failed'; failure: Failure }
  | { kind: 'cancelled' }
  | { kind: 'stopped'; reason: StopReason };

/** How a download item ended. */
export type Ending = Exclude<ItemState, { kind: 'queued' }>;

/** A download item as the database keeps it. */
export interface StoredItem {
  id: number;
  plugin: string;
  key?: string;
  title?: string;
  streams: Stream[];
  /** The path the plugin asked for, relative to `folder`. */
  path: string;
  /** The plugin's download folder when the item was queued. */
  folder: string;
  /** The tags its file is to carry. */
  tags?: DownloadTags;
  /** The address of the cover its file is to carry. */
  cover?: string;
  state: ItemState;
  thumbnail?: ThumbnailType;
  queuedAt: number;
  endedAt?: number;
}

interface ItemRow {
  id: number;
  plugin_id: string;
  item_key: string | null;
  title: string | null;
  streams: string;
  path: string;
  folder: string;
  tags: string | null;
  cover: string | null;
  saved_path: string | null;
  size: number | null;
  state: 'queued' | 'finished' | 'failed' | 'cancelled' | 'stopped';
  outcome: string | null;
  cover_failure: string | null;
  thumbnail: ThumbnailType | null;
  queued_at: number;
  ended_at: number | null;
}

/** Keeps a new download item, queued at `queuedAt`, and resolves with its id. */
export function insertItem(
  database: DatabaseSync,
  item: Pick<StoredItem, 'plugin' | 'key' | 'title' | 'streams' | 'path' | 'folder' | 'tags' | 'cover' | 'queuedAt'>
): number {
  const { lastInsertRowid } = database
    .prepare(
      `INSERT INTO downloads (plugin_id, item_key, title, streams, path, folder, tags, cover, state, queued_at)
       VALUES (:plugin, :key, :title, :streams, :path, :folder, :tags, :cover, 'queued', :queuedAt)`
    )
    .run({
      plugin: item.plugin,
      key: item.key ?? null,
      title: item.title ?? null,
      streams: JSON.stringify(item.streams),
      path: item.path,
      folder: item.folder,
      tags: item.tags === undefined ? null : JSON.stringify(item.tags),
      cover: item.cover ?? null,
      queuedAt: item.queuedAt,
    });

  return Number(lastInsertRowid);
}

/** Ends those of the items `ids` that are queued as `ending` tells, at `endedAt`, in one statement. */
export function endItems(database: DatabaseSync, ids: readonly number[], ending: Ending, endedAt: number): void {
  const finished = ending.kind === 'finished' ? ending : undefined;
  const outcome =
    ending.kind === 'failed' ? ending.failure : ending.kind === 'stopped' ? { reason: ending.reason } : undefined;

  database
    .prepare(
      `UPDATE downloads
       SET state = :state, saved_path = :savedPath, size = :size, outcome = :outcome, cover_failure = :coverFailure,
         ended_at = :endedAt
       WHERE id IN (SELECT value FROM json_each(:ids)) AND state = 'queued'`
    )
    .run({
      ids: JSON.stringify(ids),
      state: ending.kind,
      savedPath: finished?.savedPath ?? null,
      size: finished?.size ?? null,
      outcome: outcome === undefined ? null : JSON.stringify(outcome),
      coverFailure: finished?.coverFailure === undefined ? null : JSON.stringify(finished.coverFailure),
      endedAt,
    });
}

/** Queues again, at `queuedAt`, those of the items `ids` that failed, were cancelled or stopped, in one statement. */
export function requeueItems(database: DatabaseSync, ids: readonly number[], queuedAt: number): void {
  database
    .prepare(
      `UPDATE downloads SET state = 'queued', outcome = NULL, ended_at = NULL, queued_at = :queuedAt
       WHERE id IN (SELECT value FROM json_each(:ids)) AND state IN ('failed', 'cancelled', 'stopped')`
    )
    .run({ ids: JSON.stringify(ids), queuedAt });
}

/** How many items of each plugin failed or stopped, for the plugins that have any. */
export function countsToRetry(database: DatabaseSync): Map<string, number> {
  const rows = database
    .prepare(
      `SELECT plugin_id, count(*) AS count FROM downloads WHERE state IN ('failed', 'stopped') GROUP BY plugin_id`
    )
    .all() as { plugin_id: string; count: number }[];

  return new Map(rows.map((row) => [row.plugin_id, row.count]));
}

/** At most `limit` items of the plugin `plugin` that failed or stopped, in the order they were first queued. */
export function itemsToRetry(database: DatabaseSync, plugin: string, limit: number): StoredItem[] {
  const rows = database
    .prepare(
      `SELECT * FROM downloads WHERE plugin_id = :plugin AND state IN ('failed', 'stopped') ORDER BY id LIMIT :limit`
    )
    .all({ plugin, limit }) as unknown as ItemRow[];

  return rows.map(itemOf);
}

/** Stops every item not over yet, as the app quit before it was, at `endedAt`. */
export function stopUnfinished(database: DatabaseSync, endedAt: number): void {
  database
    .prepare(`UPDATE downloads SET state = 'stopped', outcome = :outcome, ended_at = :endedAt WHERE state = 'queued'`)
    .run({ outcome: JSON.stringify({ reason: 'quit' }), endedAt });
}

/** Keeps that the item `id` has a thumbnail of `type`. */
export function setThumbnail(database: DatabaseSync, id: number, type: ThumbnailType): void {
  database.prepare('UPDATE downloads SET thumbnail = :type WHERE id = :id').run({ id, type });
}

/** Whether the database keeps any download item at all. */
export function hasItems(database: DatabaseSync): boolean {
  return database.prepare('SELECT 1 FROM downloads LIMIT 1').get() !== undefined;
}

/** The item `id`, if there is one. */
export function storedItem(database: DatabaseSync, id: number): StoredItem | undefined {
  const row = database.prepare('SELECT * FROM downloads WHERE id = :id').get({ id }) as ItemRow | undefined;

  return row && itemOf(row);
}

/**
 * At most `limit` items of the history, those that are over, the last to end first, from the `offset`-th on. The items
 * skipped are counted in the index of the history's order alone, and only those given are read whole.
 */
export function historyPage(database: DatabaseSync, offset: number, limit: number): StoredItem[] {
  const rows = database
    .prepare(
      `SELECT * FROM downloads WHERE id IN (
         SELECT id FROM downloads WHERE ended_at IS NOT NULL ORDER BY ended_at DESC, id DESC LIMIT :limit OFFSET :offset
       )
       ORDER BY ended_at DESC, id DESC`
    )
    .all({ offset, limit }) as unknown as ItemRow[];

  return rows.map(itemOf);
}

/** How many items the history holds: those that are over. */
export function countHistory(database: DatabaseSync): number {
  const { count } = database.prepare('SELECT count(*) AS count FROM downloads WHERE ended_at IS NOT NULL').get() as {
    count: number;
  };

  return count;
}

/** Those of `keys` that name a finished item of the plugin `plugin`, in their order. */
export function downloadedKeys(database: DatabaseSync, plugin: string, keys: readonly string[]): string[] {
  const rows = database
    .prepare(
      `SELECT DISTINCT item_key FROM downloads
       WHERE plugin_id = :plugin AND state = 'finished' AND item_key IN (SELECT value FROM json_each(:keys))`
    )
    .all({ plugin, keys: JSON.stringify(keys) }) as { item_key: string }[];
  const finished = new Set(rows.map((row) => row.item_key));

  return keys.filter((key) => finished.has(key));
}

/**
 * What the database knows of each of `keys`, item keys of the plugin `plugin`, in their order: whether an item under it
 * is queued, whether one finished, and how the last of them to end ended, the one queued later among those that ended
 * at once. Reads the items of the keys alone, by the index of the plugin's keys.
 */
export function keyStates(database: DatabaseSync, plugin: string, keys: readonly string[]): KeyState[] {
  const rows = database
    .prepare(
      `SELECT id, item_key, state, ended_at FROM downloads
       WHERE plugin_id = :plugin AND item_key IN (SELECT value FROM json_each(:keys))`
    )
    .all({ plugin, keys: JSON.stringify(keys) }) as Pick<ItemRow, 'id' | 'item_key' | 'state' | 'ended_at'>[];
  const known = new Map<string, { state: KeyState; last?: { id: number; endedAt: number } }>();

  for (const row of rows) {
    const key = row.item_key as string;
    const entry = known.get(key) ?? { state: { key, queued: false, downloaded: false } };

    known.set(key, entry);

    if (row.state === 'queued') {
      entry.state.queued = true;
      continue;
    }

    if (row.state === 'finished') {
      entry.state.downloaded = true;
    }

    const endedAt = row.ended_at as number;
    const later =
      entry.last === undefined ||
      endedAt > entry.last.endedAt ||
      (endedAt === entry.last.endedAt && row.id > entry.last.id);

    if (later) {
      entry.last = { id: row.id, endedAt };
      entry.state.ended = row.state;
    }
  }

  return keys.map((key) => ({ ...(known.get(key)?.state ?? { key, queued: false, downloaded: false }) }));
}

function itemOf(row: ItemRow): StoredItem {
  return {
    id: row.id,
    plugin: row.plugin_id,
    ...(row.item_key !== null && { key: row.item_key }),
    ...(row.title !== null && { title: row.title }),
    streams: JSON.parse(row.streams) as Stream[],
    path: row.path,
    folder: row.folder,
    ...(row.tags !== null && { tags: JSON.parse(row.tags) as DownloadTags }),
    ...(row.cover !== null && { cover: row.cover }),
    state: stateOf(row),
    ...(row.thumbnail !== null && { thumbnail: row.thumbnail }),
    queuedAt: row.queued_at,
    ...(row.ended_at !== null && { endedAt: row.ended_at }),
  };
}

function stateOf(row: ItemRow): ItemState {
  if (row.state === 'finished') {
    return {
      kind: 'finished',
      savedPath: row.saved_path as string,
      size: row.size as number,
      ...(row.cover_failure !== null && { coverFailure: JSON.parse(row.cover_failure) as CoverFailure }),
    };
  }

  if (row.state === 'failed') {
    return { kind: 'failed', failure: JSON.parse(row.outcome as string) as Failure };
  }

  if (row.state === 'stopped') {
    return { kind: 'stopped', reason: (JSON.parse(row.outcome as string) as { reason: StopReason }).reason };
  }

  return { kind: row.state };
}
