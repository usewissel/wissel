import type { DatabaseSync } from 'node:sqlite';
import type { Stream } from '@wissel/sdk';

import type { PlaylistProblem } from './playlist';

/** The types of the thumbnails kept for download items: those of the images the host shows. */
export type ThumbnailType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/**
 * Why a download item failed, and what happened, as the host tells it: its request was refused as outside the plugin's
 * sites (`forbidden`) or failed on the way (`network`); the site answered with a status the download does not take
 * (`status`); the file could not be written or saved (`file`), with the system's code for why, if it gave one; the
 * playlist of an HLS stream is not one the host downloads (`playlist`), and why; or its streams could not be put
 * together (`ffmpeg`), as ffmpeg was not there to run or failed.
 */
export type Failure =
  | { kind: 'forbidden' | 'network'; message: string }
  | { kind: 'status'; status: number; message: string }
  | { kind: 'file'; message: string; code?: string }
  | { kind: 'playlist'; reason: PlaylistProblem; message: string }
  | { kind: 'ffmpeg'; reason: 'missing' | 'failed'; message: string };

/** Why a download item stopped: its plugin could no longer run, or the app quit while it was not over. */
export type StopReason = 'plugin' | 'quit';

/** Where a download item stands as the database keeps it: queued until it is over, then how it ended. */
export type ItemState =
  | { kind: 'queued' }
  | { kind: 'finished'; savedPath: string; size: number }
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
  state: ItemState;
  thumbnail?: ThumbnailType;
  queuedAt: number;
  endedAt?: number;
}

/** Where a page of the history starts: after the item `id`, which ended at `endedAt`. */
export interface HistoryCursor {
  endedAt: number;
  id: number;
}

/** The items of a page of the history, and where the next page starts, if there is one. */
export interface StoredHistoryPage {
  items: StoredItem[];
  next: HistoryCursor | null;
}

interface ItemRow {
  id: number;
  plugin_id: string;
  item_key: string | null;
  title: string | null;
  streams: string;
  path: string;
  folder: string;
  saved_path: string | null;
  size: number | null;
  state: 'queued' | 'finished' | 'failed' | 'cancelled' | 'stopped';
  outcome: string | null;
  thumbnail: ThumbnailType | null;
  queued_at: number;
  ended_at: number | null;
}

/** Keeps a new download item, queued at `queuedAt`, and resolves with its id. */
export function insertItem(
  database: DatabaseSync,
  item: Pick<StoredItem, 'plugin' | 'key' | 'title' | 'streams' | 'path' | 'folder' | 'queuedAt'>
): number {
  const { lastInsertRowid } = database
    .prepare(
      `INSERT INTO downloads (plugin_id, item_key, title, streams, path, folder, state, queued_at)
       VALUES (:plugin, :key, :title, :streams, :path, :folder, 'queued', :queuedAt)`
    )
    .run({
      plugin: item.plugin,
      key: item.key ?? null,
      title: item.title ?? null,
      streams: JSON.stringify(item.streams),
      path: item.path,
      folder: item.folder,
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
       SET state = :state, saved_path = :savedPath, size = :size, outcome = :outcome, ended_at = :endedAt
       WHERE id IN (SELECT value FROM json_each(:ids)) AND state = 'queued'`
    )
    .run({
      ids: JSON.stringify(ids),
      state: ending.kind,
      savedPath: finished?.savedPath ?? null,
      size: finished?.size ?? null,
      outcome: outcome === undefined ? null : JSON.stringify(outcome),
      endedAt,
    });
}

/** Queues again, at `queuedAt`, the item `id`, which failed, was cancelled or stopped. */
export function requeueItem(database: DatabaseSync, id: number, queuedAt: number): void {
  database
    .prepare(
      `UPDATE downloads SET state = 'queued', outcome = NULL, ended_at = NULL, queued_at = :queuedAt
       WHERE id = :id AND state IN ('failed', 'cancelled', 'stopped')`
    )
    .run({ id, queuedAt });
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
 * A page of at most `limit` items of the history, those that are over, the last to end first, starting after
 * `before`, or at the start of the history.
 */
export function historyPage(database: DatabaseSync, before: HistoryCursor | null, limit: number): StoredHistoryPage {
  const after = before === null ? '' : 'AND (ended_at, id) < (:endedAt, :id)';
  const rows = database
    .prepare(
      `SELECT * FROM downloads WHERE ended_at IS NOT NULL ${after}
       ORDER BY ended_at DESC, id DESC LIMIT :limit`
    )
    .all({ ...before, limit: limit + 1 }) as unknown as ItemRow[];
  const items = rows.slice(0, limit).map(itemOf);
  const last = items.at(-1);

  return {
    items,
    next: rows.length > limit && last?.endedAt !== undefined ? { endedAt: last.endedAt, id: last.id } : null,
  };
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

function itemOf(row: ItemRow): StoredItem {
  return {
    id: row.id,
    plugin: row.plugin_id,
    ...(row.item_key !== null && { key: row.item_key }),
    ...(row.title !== null && { title: row.title }),
    streams: JSON.parse(row.streams) as Stream[],
    path: row.path,
    folder: row.folder,
    state: stateOf(row),
    ...(row.thumbnail !== null && { thumbnail: row.thumbnail }),
    queuedAt: row.queued_at,
    ...(row.ended_at !== null && { endedAt: row.ended_at }),
  };
}

function stateOf(row: ItemRow): ItemState {
  if (row.state === 'finished') {
    return { kind: 'finished', savedPath: row.saved_path as string, size: row.size as number };
  }

  if (row.state === 'failed') {
    return { kind: 'failed', failure: JSON.parse(row.outcome as string) as Failure };
  }

  if (row.state === 'stopped') {
    return { kind: 'stopped', reason: (JSON.parse(row.outcome as string) as { reason: StopReason }).reason };
  }

  return { kind: row.state };
}
